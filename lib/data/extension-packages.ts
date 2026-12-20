import "server-only";

import {
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import {
  type DbSchema,
  type Manifest,
  parseDbSchema,
} from "@deplocloud/sdk/manifest";
import {
  checkPackage,
  type CheckName,
  type CheckResult,
} from "@deplocloud/sdk/package";

import { getCurrentUser } from "../auth/current-user";
import {
  resumeWorker,
  workerHealth,
  type WorkerHealth,
} from "../extensions/breaker";
import {
  PACKAGE_FILE,
  extensionsDir,
  installationDir,
  stagedDir,
  stagedRoot,
  unpackInto,
} from "../extensions/files";
import {
  type Decision,
  executeOwn,
  judgeStorageDrop,
  judgeStorageSchema,
} from "../extensions/judge";
import { and, eq, ne } from "drizzle-orm";

import { getDb } from "../db/client";
import { extensionInstallations } from "../db/schema/control-plane/extensions";
import { activityText } from "../i18n/activity-text";
import { userError, type UserError } from "../i18n/user-error";
import { newId } from "../ids";
import { requireInstanceAdmin } from "../membership";
import { BUILTIN_ROLE_KEYS } from "../membership-shared";
import type { Role } from "../types/identity";
import { DEPLO_VERSION } from "../version";
import { recordActivity } from "./activity";
import {
  listInstallations,
  registerInstallation,
  removeInstallation,
  type ExtensionInstallation,
} from "./extension-installations";
import { requireExperimentalFeature } from "./experimental-features/settings";
import {
  grantExtensionDefaults,
  revokeExtensionPermissions,
} from "./roles/extension-grants";
import { dropStorage, storageSizes } from "./extension-storage/removed";
import {
  applyStorage,
  storageChanges,
  storageSchema,
} from "./extension-storage/schema";

export const STAGED_TTL_MS = 60 * 60_000;

export interface ExtensionSummary {
  slug: string;
  name: string;
  version: string;
  description: string;
  author: { name: string; url: string | null };
  verified: boolean;
}

export interface StagedPackage extends ExtensionSummary {
  stagedId: string;
  permissions: string[];
  // Its function permissions, and which built-in roles the install gives each one to.
  userPermissions: StagedUserPermission[];
}

export interface StagedUserPermission {
  name: string;
  label: string;
  reach: "resource" | "team" | "instance";
  // Empty for instance reach: nobody is given it, only an instance admin uses it.
  roles: Role[];
}

export interface InstalledExtension extends ExtensionSummary {
  id: string;
  status: "active" | "incompatible";
  installedAt: string;
  // Null for an extension with no worker: nothing of it runs on the server.
  worker: WorkerHealth | null;
  // What its `ext_<slug>` schema takes; null when it keeps no data.
  dataBytes: number | null;
}

export type StageResult =
  | { ok: true; staged: StagedPackage }
  | { ok: false; check: CheckName; message: string; conflict?: true };

async function requireExtensions(): Promise<{ userId: string }> {
  const admin = await requireInstanceAdmin();
  await requireExperimentalFeature("extensions");
  return admin;
}

const summaryOf = (m: Manifest, verified: boolean): ExtensionSummary => ({
  slug: m.slug,
  name: m.name,
  version: m.version,
  description: m.description,
  author: { name: m.author.name, url: m.author.url ?? null },
  verified,
});

// shortcut: no marketplace public key, so every package is unverified; the key arrives with the marketplace.
const check = (zip: Uint8Array): CheckResult =>
  checkPackage(zip, { deploVersion: DEPLO_VERSION });

// checkPackage already refused a db/schema.json that does not parse.
function declaredTables(
  contents: ReadonlyMap<string, Uint8Array>,
): DbSchema | null {
  const raw = contents.get("db/schema.json");
  if (!raw) return null;
  const parsed = parseDbSchema(JSON.parse(new TextDecoder().decode(raw)));
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  return parsed.schema;
}

const usesStorage = (m: Manifest, declared: DbSchema | null) =>
  declared !== null ||
  m.permissions.some((p) => p === "storage.read" || p === "storage.write");

// Data with no installation on record can't be deleted from the card: an admin removes it on the server.
async function storageRefused(
  m: Manifest,
  changes: string[],
  except: string | null = null,
  db: Pick<ReturnType<typeof getDb>, "select"> = getDb(),
): Promise<UserError> {
  const [earlier] = await db
    .select({ id: extensionInstallations.id })
    .from(extensionInstallations)
    .where(
      and(
        eq(extensionInstallations.slug, m.slug),
        except ? ne(extensionInstallations.id, except) : undefined,
      ),
    )
    .limit(1);
  return userError(
    earlier
      ? "instance.extensions.storageChanged"
      : "instance.extensions.storageOrphaned",
    { name: m.name, changes: changes.join("; ") },
  );
}

// The Judge logs the DDL before it runs, and refuses it when it would drop or change kept data.
async function judgeDdl(
  installationId: string,
  m: Manifest,
  schema: string,
  declared: DbSchema | null,
): Promise<Decision> {
  let changes: string[] = [];
  try {
    return await judgeStorageSchema(installationId, schema, async () => {
      changes = await storageChanges(getDb(), schema, declared);
      return changes.length
        ? {
            code: "CONFLICT",
            reason: `kept data would change: ${changes.join("; ")}`,
            message: "The data kept from an earlier install would change.",
          }
        : null;
    });
  } catch (e) {
    throw changes.length ? await storageRefused(m, changes, installationId) : e;
  }
}

async function liveWithSlug(slug: string) {
  return (await listInstallations()).find((r) => r.slug === slug);
}

const expired = (mtimeMs: number) => Date.now() - mtimeMs > STAGED_TTL_MS;

// Lazy: every upload clears what was staged more than an hour ago and never installed.
async function sweepStaged(): Promise<void> {
  const names = await readdir(stagedRoot()).catch(() => [] as string[]);
  await Promise.all(
    names.map(async (name) => {
      const dir = join(stagedRoot(), name);
      const s = await stat(dir).catch(() => null);
      if (s && expired(s.mtimeMs))
        await rm(dir, { recursive: true, force: true }).catch(() => {});
    }),
  );
}

/** Runs the install checks on an uploaded .depx and keeps it for an hour, until installed. */
export async function stageExtensionPackage(
  zip: Uint8Array,
): Promise<StageResult> {
  await requireExtensions();
  await sweepStaged();
  const checked = check(zip);
  if (!checked.ok)
    return { ok: false, check: checked.check, message: checked.message };
  const m = checked.manifest;
  if (await liveWithSlug(m.slug))
    return {
      ok: false,
      check: "manifest",
      message: userError("instance.extensions.installed", { name: m.name })
        .localized,
      conflict: true,
    };
  // Data kept from an earlier install only grows: a package that would drop or change it is refused.
  const changes = await storageChanges(
    getDb(),
    storageSchema(m.slug),
    declaredTables(checked.contents),
  );
  if (changes.length)
    return {
      ok: false,
      check: "manifest",
      message: (await storageRefused(m, changes)).localized,
    };
  const stagedId = newId("stg");
  const dir = join(stagedRoot(), stagedId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, PACKAGE_FILE), zip);
  return {
    ok: true,
    staged: {
      stagedId,
      ...summaryOf(m, checked.verified),
      permissions: [...m.permissions],
      userPermissions: (m.user_permissions ?? []).map((u) => ({
        name: u.name,
        label: u.label,
        reach: u.reach,
        roles:
          u.reach === "instance"
            ? []
            : BUILTIN_ROLE_KEYS.filter((key) => u.defaults[key]),
      })),
    },
  };
}

function installedOf(
  row: ExtensionInstallation,
  health?: WorkerHealth,
  dataBytes: number | null = null,
): InstalledExtension {
  // Written by installExtension only after checkPackage passed it.
  const m = row.manifest as Manifest;
  return {
    id: row.id,
    ...summaryOf(m, row.verified),
    status: row.status as InstalledExtension["status"],
    installedAt: row.installedAt,
    worker: m.worker ? (health ?? null) : null,
    dataBytes,
  };
}

async function withHealth(
  rows: ExtensionInstallation[],
): Promise<InstalledExtension[]> {
  const [health, sizes] = await Promise.all([
    workerHealth(rows),
    storageSizes(),
  ]);
  const bytes = new Map(sizes.map((s) => [s.schema, s.bytes]));
  return rows.map((r) =>
    installedOf(r, health.get(r.id), bytes.get(storageSchema(r.slug)) ?? null),
  );
}

async function readStaged(stagedId: string): Promise<Uint8Array> {
  const dir = stagedDir(stagedId);
  const s = dir ? await stat(dir).catch(() => null) : null;
  if (!dir || !s || expired(s.mtimeMs)) {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw userError("instance.extensions.notStaged");
  }
  return new Uint8Array(await readFile(join(dir, PACKAGE_FILE)));
}

/** Installs a staged package, checked again from disk: nothing the browser said about it is trusted. */
export async function installExtension(
  stagedId: string,
): Promise<InstalledExtension> {
  await requireExtensions();
  const zip = await readStaged(stagedId);
  const checked = check(zip);
  if (!checked.ok) throw new Error(checked.message);
  const row = await registerInstallation({
    manifest: checked.manifest,
    verified: checked.verified,
  });
  const m = checked.manifest;
  const declared = declaredTables(checked.contents);
  try {
    await mkdir(extensionsDir(), { recursive: true });
    await unpackInto(installationDir(row.id), zip, checked.contents);
    const schema = storageSchema(m.slug);
    const decision = usesStorage(m, declared)
      ? await judgeDdl(row.id, m, schema, declared)
      : null;
    await getDb().transaction(async (tx) => {
      const changes = decision
        ? await executeOwn(decision, (slug) =>
            applyStorage(tx, storageSchema(slug), declared),
          )
        : await storageChanges(tx, schema, declared);
      if (changes.length) throw await storageRefused(m, changes, row.id, tx);
      await grantExtensionDefaults(tx, m);
    });
  } catch (e) {
    await removeInstallation(row.id).catch(() => {});
    await rm(installationDir(row.id), { recursive: true, force: true });
    throw e;
  }
  await rm(stagedDir(stagedId)!, { recursive: true, force: true }).catch(
    () => {},
  );
  const user = await getCurrentUser();
  await recordActivity(
    "instance",
    activityText("instance.extensionInstalled", {
      name: checked.manifest.name,
      version: checked.manifest.version,
    }),
    user?.name ?? "",
  );
  return (await withHealth([row]))[0];
}

/** Every installed extension, newest first. */
export async function listExtensions(): Promise<InstalledExtension[]> {
  await requireExtensions();
  return withHealth(await listInstallations());
}

/** Turns a paused extension back on at once, instead of waiting for its next retry. */
export async function resumeExtension(id: string): Promise<InstalledExtension> {
  await requireExtensions();
  const row = (await listInstallations()).find((r) => r.id === id);
  if (!row || !(await resumeWorker(id)))
    throw userError("instance.extensions.notFound");
  const user = await getCurrentUser();
  await recordActivity(
    "instance",
    activityText("instance.extensionResumed", { name: installedOf(row).name }),
    user?.name ?? "",
  );
  const [fresh] = (await listInstallations()).filter((r) => r.id === id);
  return (await withHealth([fresh]))[0];
}

/** Uninstalls an extension and deletes its files; its data stays unless the admin deletes it. The row stays, marked removed. */
export async function uninstallExtension(
  id: string,
  opts: { deleteData?: boolean } = {},
): Promise<void> {
  await requireExtensions();
  const row = (await listInstallations()).find((r) => r.id === id);
  if (!row) throw userError("instance.extensions.notFound");
  const schema = storageSchema(row.slug);
  // Judged while the installation is active: no log row, no uninstall and no drop.
  const drop =
    opts.deleteData && (await storageSizes()).some((s) => s.schema === schema)
      ? await judgeStorageDrop(id, schema)
      : null;
  await removeInstallation(id);
  await revokeExtensionPermissions(row.slug);
  await rm(installationDir(id), { recursive: true, force: true });
  const { name } = installedOf(row);
  const user = await getCurrentUser();
  await recordActivity(
    "instance",
    activityText("instance.extensionUninstalled", { name }),
    user?.name ?? "",
  );
  if (drop) await executeOwn(drop, (slug) => dropStorage(slug, name));
}
