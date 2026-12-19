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

import type { Manifest } from "@deplocloud/sdk/manifest";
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
import { activityText } from "../i18n/activity-text";
import { userError } from "../i18n/user-error";
import { newId } from "../ids";
import { requireInstanceAdmin } from "../membership";
import { DEPLO_VERSION } from "../version";
import { recordActivity } from "./activity";
import {
  listInstallations,
  registerInstallation,
  removeInstallation,
  type ExtensionInstallation,
} from "./extension-installations";
import { requireExperimentalFeature } from "./experimental-features/settings";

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
}

export interface InstalledExtension extends ExtensionSummary {
  id: string;
  status: "active" | "incompatible";
  installedAt: string;
  // Null for an extension with no worker: nothing of it runs on the server.
  worker: WorkerHealth | null;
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
    },
  };
}

function installedOf(
  row: ExtensionInstallation,
  health?: WorkerHealth,
): InstalledExtension {
  // Written by installExtension only after checkPackage passed it.
  const m = row.manifest as Manifest;
  return {
    id: row.id,
    ...summaryOf(m, row.verified),
    status: row.status as InstalledExtension["status"],
    installedAt: row.installedAt,
    worker: m.worker ? (health ?? null) : null,
  };
}

async function withHealth(
  rows: ExtensionInstallation[],
): Promise<InstalledExtension[]> {
  const health = await workerHealth(rows);
  return rows.map((r) => installedOf(r, health.get(r.id)));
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
  try {
    await mkdir(extensionsDir(), { recursive: true });
    await unpackInto(installationDir(row.id), zip, checked.contents);
  } catch (e) {
    await removeInstallation(row.id).catch(() => {});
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

/** Uninstalls an extension and deletes its files; the installation row stays, marked removed. */
export async function uninstallExtension(id: string): Promise<void> {
  await requireExtensions();
  const row = (await listInstallations()).find((r) => r.id === id);
  if (!row) throw userError("instance.extensions.notFound");
  await removeInstallation(id);
  await rm(installationDir(id), { recursive: true, force: true });
  const user = await getCurrentUser();
  await recordActivity(
    "instance",
    activityText("instance.extensionUninstalled", {
      name: installedOf(row).name,
    }),
    user?.name ?? "",
  );
}
