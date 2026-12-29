import "server-only";

import { and, desc, eq, isNull, ne } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import {
  extensionBadges,
  extensionInstallations,
} from "../../db/schema/control-plane/extensions";
import type { Signer } from "../../extensions/signing-keys";
import { newId, nowIso } from "../../ids";
import { userError } from "../../i18n/user-error";
import { requireInstanceAdmin } from "../../membership";
import { settingsEditor } from "./settings";
import { dropExtensionPermissions } from "../roles/extension-grants";
import { type Db } from "../roles/role-guards";

export type ExtensionInstallation = typeof extensionInstallations.$inferSelect;

const SLUG = /^[a-z0-9][a-z0-9-]{2,47}$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

// shortcut: only what the registry reads is checked, until the .depx install brings the full manifest schema.
function manifestHead(manifest: unknown): {
  slug: string;
  version: string;
  name: string;
} {
  const m = manifest as {
    slug?: unknown;
    version?: unknown;
    name?: unknown;
  } | null;
  if (typeof m !== "object" || m === null || Array.isArray(m))
    throw userError("instance.extensions.manifest");
  if (typeof m.slug !== "string" || !SLUG.test(m.slug))
    throw userError("instance.extensions.slug");
  if (typeof m.version !== "string" || !VERSION.test(m.version))
    throw userError("instance.extensions.version");
  const name = typeof m.name === "string" && m.name.trim() ? m.name : m.slug;
  return { slug: m.slug, version: m.version, name };
}

interface InstallationVersion {
  manifest: unknown;
  verified: boolean;
  origin: "upload" | "profile";
  signedBy: Signer | null;
}

/** Records an installed extension, once the caller checked the instance admin; a slug already installed and not removed is refused. */
export async function registerInstallation(
  input: InstallationVersion & { userId: string | null },
): Promise<ExtensionInstallation> {
  const { slug, version, name } = manifestHead(input.manifest);
  return getDb().transaction(async (tx) => {
    const [live] = await tx
      .select({ id: extensionInstallations.id })
      .from(extensionInstallations)
      .where(
        and(
          eq(extensionInstallations.slug, slug),
          ne(extensionInstallations.status, "removed"),
        ),
      )
      .limit(1);
    if (live) throw userError("instance.extensions.installed", { name });
    const [row] = await tx
      .insert(extensionInstallations)
      .values({
        id: newId("ext"),
        slug,
        version,
        manifest: input.manifest,
        verified: input.verified,
        origin: input.origin,
        signedBy: input.signedBy,
        installedBy: input.userId,
        installedAt: nowIso(),
      })
      .returning();
    return row;
  });
}

/** Marks a registered installation finished, in the transaction that finishes it; undefined when another start got there first. */
export async function finishInstallation(
  tx: DbTx,
  id: string,
  { manifest, verified, origin, signedBy }: InstallationVersion,
): Promise<ExtensionInstallation | undefined> {
  const now = nowIso();
  const [row] = await tx
    .update(extensionInstallations)
    // What it failed at while cut short, with no files to run, no longer counts.
    .set({
      version: manifestHead(manifest).version,
      manifest,
      verified,
      origin,
      signedBy,
      pausedUntil: null,
      pauses: 0,
      resumedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(extensionInstallations.id, id),
        isNull(extensionInstallations.updatedAt),
        ne(extensionInstallations.status, "removed"),
      ),
    )
    .returning();
  return row;
}

/** Moves a live installation to a new manifest, in the caller's transaction once it checked the instance admin; refused when another update got there first. */
export async function switchInstallationVersion(
  tx: DbTx,
  from: Pick<ExtensionInstallation, "id" | "version" | "origin">,
  { manifest, verified, origin, signedBy }: InstallationVersion,
): Promise<ExtensionInstallation> {
  const { version } = manifestHead(manifest);
  const now = nowIso();
  const [row] = await tx
    .update(extensionInstallations)
    // A new version starts with a closed breaker: the old code's failures no longer count.
    .set({
      version,
      manifest,
      verified,
      origin,
      signedBy,
      // Checked against this Deplo before it got here.
      status: "active",
      pausedUntil: null,
      pauses: 0,
      resumedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(extensionInstallations.id, from.id),
        eq(extensionInstallations.version, from.version),
        eq(extensionInstallations.origin, from.origin),
        ne(extensionInstallations.status, "removed"),
      ),
    )
    .returning();
  if (!row) throw userError("instance.extensions.notFound");
  return row;
}

/** The installation a slug has right now, for a caller that checked who asks. */
export async function liveInstallation(
  slug: string,
): Promise<ExtensionInstallation | undefined> {
  const [row] = await getDb()
    .select()
    .from(extensionInstallations)
    .where(
      and(
        eq(extensionInstallations.slug, slug),
        ne(extensionInstallations.status, "removed"),
      ),
    );
  return row;
}

/** Locks a live installation until the transaction ends: its runs wait to start, and read the version it leaves. */
export async function lockInstallation(
  tx: DbTx,
  id: string,
): Promise<{ version: string } | undefined> {
  const [row] = await tx
    .select({ version: extensionInstallations.version })
    .from(extensionInstallations)
    .where(
      and(
        eq(extensionInstallations.id, id),
        ne(extensionInstallations.status, "removed"),
      ),
    )
    // Not "update": a new run's row points here, and its insert would wait on a connection of its own.
    .for("no key update");
  return row;
}

/** Every installation, newest first; removed ones only when asked. */
export async function listInstallations(
  opts: { removed?: boolean } = {},
): Promise<ExtensionInstallation[]> {
  await requireInstanceAdmin();
  return getDb()
    .select()
    .from(extensionInstallations)
    .where(
      opts.removed ? undefined : ne(extensionInstallations.status, "removed"),
    )
    .orderBy(
      desc(extensionInstallations.installedAt),
      desc(extensionInstallations.id),
    );
}

/** The installed extensions whose settings the caller may change; none for anybody else. */
export async function listConfigurableInstallations(): Promise<
  ExtensionInstallation[]
> {
  const may = await settingsEditor();
  const rows = await getDb()
    .select()
    .from(extensionInstallations)
    .where(ne(extensionInstallations.status, "removed"))
    .orderBy(extensionInstallations.slug);
  return rows.filter((r) => may(r.slug));
}

/** Marks an installation removed and takes its permissions back from everyone; the row stays for the decision log. */
export async function removeInstallation(id: string): Promise<void> {
  await requireInstanceAdmin();
  await getDb().transaction(async (tx) => {
    await dropExtensionPermissions(
      tx,
      await markInstallationRemoved(id, {}, tx),
    );
  });
}

/** The mark alone, with nobody asking: an install that failed takes its own row back out. Returns its slug. */
export async function markInstallationRemoved(
  id: string,
  only: { unfinished?: boolean } = {},
  db: Db = getDb(),
): Promise<string> {
  const [done] = await db
    .update(extensionInstallations)
    .set({ status: "removed", removedAt: nowIso() })
    .where(
      and(
        eq(extensionInstallations.id, id),
        ne(extensionInstallations.status, "removed"),
        only.unfinished ? isNull(extensionInstallations.updatedAt) : undefined,
      ),
    )
    .returning({ slug: extensionInstallations.slug });
  if (!done) throw userError("instance.extensions.notFound");
  await db
    .delete(extensionBadges)
    .where(eq(extensionBadges.installationId, id));
  return done.slug;
}
