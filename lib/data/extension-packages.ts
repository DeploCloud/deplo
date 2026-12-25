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
  compareSemver,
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
import { compatProblem, type CompatProblem } from "../extensions/compat";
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
import {
  extensionMessages,
  localizeDiff,
  localizeManifest,
  packageMessages,
} from "../extensions/locales";
import {
  diffManifests,
  stagedUserPermission,
  type ManifestDiff,
  type StagedUserPermission,
} from "../extensions/manifest-diff";
import { webhookPath } from "../extensions/webhooks";
import { waitForRuns } from "../extensions/worker-run";
import { getDb } from "../db/client";
import { activityText } from "../i18n/activity-text";
import { currentLocale } from "../i18n/request-locale";
import { userError, type UserError } from "../i18n/user-error";
import { newId } from "../ids";
import { isInstanceAdmin, requireInstanceAdmin } from "../membership";
import { DEPLO_VERSION } from "../version";
import { recordActivity } from "./activity";
import {
  listConfigurableInstallations,
  listInstallations,
  lockInstallation,
  registerInstallation,
  removeInstallation,
  switchInstallationVersion,
  type ExtensionInstallation,
} from "./extension-installations";
import {
  experimentalFeaturesOn,
  requireExperimentalFeature,
} from "./experimental-features/settings";
import {
  checkSettingChanges,
  extensionSettingsOf,
  judgeSettings,
  writeSettings,
  type ExtensionSetting,
  type SettingChange,
} from "./extension-settings";
import { instancePublicBaseUrl } from "./instance-settings/settings-store";
import {
  grantExtensionDefaults,
  revokeExtensionPermissions,
  updateExtensionGrants,
} from "./roles/extension-grants";
import { deleteKeptData, keptData } from "./extension-storage/removed";
import {
  applyStorage,
  storageChanges,
  storageDiff,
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
  // The label of each url setting a `net.fetch.configurable` destination names.
  settingLabels: Record<string, string>;
  // What the install asks to fill in; one kept from an earlier install says so.
  settings: ExtensionSetting[];
  // The addresses it opens to the outside, one per webhook.
  webhooks: { id: string; label: string }[];
  // Set when its slug is installed in a lower version: the upload is an update.
  update: StagedUpdate | null;
}

export interface StagedUpdate {
  installationId: string;
  fromVersion: string;
  diff: ManifestDiff;
}

export type { StagedUserPermission };

export interface InstalledExtension extends ExtensionSummary {
  id: string;
  status: "active" | "incompatible";
  // Why this Deplo cannot run it; null while it can.
  problem: CompatProblem | null;
  installedAt: string;
  // Null for an extension with no worker: nothing of it runs on the server.
  worker: WorkerHealth | null;
  // What its `ext_<slug>` schema takes; null when it keeps no data and no setting.
  dataBytes: number | null;
  settings: ExtensionSetting[];
  // Whoever has the address can call it: only an instance admin reads it.
  webhooks: { id: string; label: string; url: string }[];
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

const storageRefused = (
  m: Manifest,
  changes: string[],
  update = false,
): UserError =>
  userError(
    update
      ? "instance.extensions.updateStorageChanged"
      : "instance.extensions.storageChanged",
    { name: m.name, version: m.version, changes: changes.join("; ") },
  );

const updatedMeanwhile = (m: Manifest, installed: string): UserError =>
  userError("instance.extensions.updatedMeanwhile", {
    name: m.name,
    version: installed,
  });

const notNewer = (m: Manifest, installed: string): UserError =>
  userError("instance.extensions.notNewer", {
    name: m.name,
    version: m.version,
    installed,
  });

// The Judge logs the DDL before it runs, and refuses it when it would drop or change kept data.
async function judgeDdl(
  installationId: string,
  m: Manifest,
  schema: string,
  declared: DbSchema | null,
  mainAction: "install" | "update" = "install",
): Promise<Decision> {
  let changes: string[] = [];
  try {
    return await judgeStorageSchema(
      installationId,
      schema,
      async () => {
        changes = await storageChanges(getDb(), schema, declared);
        return changes.length
          ? {
              code: "CONFLICT",
              reason: `kept data would change: ${changes.join("; ")}`,
              message: "The data kept from an earlier install would change.",
            }
          : null;
      },
      mainAction,
    );
  } catch (e) {
    throw changes.length
      ? storageRefused(m, changes, mainAction === "update")
      : e;
  }
}

// Uploads never carry instance actions: neither a package that asks for a profile, signed or not, nor one over the profile's own extension.
const uploadProblem = (
  m: Manifest,
  live: ExtensionInstallation | undefined,
): UserError | null =>
  "profile" in m
    ? userError("instance.extensions.profileOnly", { name: m.name })
    : live?.origin === "profile"
      ? userError("instance.extensions.profileOwned", {
          name: (live.manifest as Manifest).name,
        })
      : null;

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

/** Runs the install checks on an uploaded .depx and keeps it for an hour, until installed or updated to. */
export async function stageExtensionPackage(
  zip: Uint8Array,
): Promise<StageResult> {
  await requireExtensions();
  await sweepStaged();
  const checked = check(zip);
  if (!checked.ok)
    return { ok: false, check: checked.check, message: checked.message };
  const m = checked.manifest;
  const live = await liveWithSlug(m.slug);
  const problem = uploadProblem(m, live);
  if (problem)
    return { ok: false, check: "manifest", message: problem.localized };
  // Only a higher version updates: going back is an uninstall, which keeps the data.
  if (live && compareSemver(m.version, live.version) <= 0)
    return {
      ok: false,
      check: "manifest",
      message: notNewer(m, live.version).localized,
      conflict: true,
    };
  // Kept data only grows: a package that would drop or change it is refused.
  const db = await storageDiff(
    getDb(),
    storageSchema(m.slug),
    declaredTables(checked.contents),
  );
  if (db.errors.length)
    return {
      ok: false,
      check: "manifest",
      message: storageRefused(m, db.errors, !!live).localized,
    };
  const stagedId = newId("stg");
  const dir = join(stagedRoot(), stagedId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, PACKAGE_FILE), zip);
  const lang = currentLocale();
  const messages = packageMessages(checked.contents, lang);
  const shown = localizeManifest(m, messages);
  return {
    ok: true,
    staged: {
      stagedId,
      ...summaryOf(shown, checked.verified),
      permissions: [...m.permissions],
      userPermissions: (shown.user_permissions ?? []).map(stagedUserPermission),
      settingLabels: Object.fromEntries(
        Object.entries(shown.settings ?? {}).map(([k, v]) => [k, v.label]),
      ),
      settings: await extensionSettingsOf(shown),
      webhooks: shown.webhooks ?? [],
      update: live
        ? {
            installationId: live.id,
            fromVersion: live.version,
            diff: localizeDiff(
              diffManifests(live.manifest as Manifest, m, db),
              await extensionMessages(live.id, lang),
              messages,
            ),
          }
        : null,
    },
  };
}

function installedOf(
  row: ExtensionInstallation,
  // The row's manifest, in the language of who reads.
  m: Manifest,
  baseUrl: string,
  settings: ExtensionSetting[],
  health?: WorkerHealth,
  dataBytes: number | null = null,
): InstalledExtension {
  return {
    id: row.id,
    ...summaryOf(m, row.verified),
    status: row.status as InstalledExtension["status"],
    problem: row.status === "incompatible" ? compatProblem(m) : null,
    installedAt: row.installedAt,
    worker: m.worker ? (health ?? null) : null,
    dataBytes,
    settings,
    webhooks: (m.webhooks ?? []).map((w) => ({
      ...w,
      url: `${baseUrl}${webhookPath(row.id, w.id)}`,
    })),
  };
}

async function withHealth(
  rows: ExtensionInstallation[],
): Promise<InstalledExtension[]> {
  const shown = await Promise.all(
    rows.map(async (r) =>
      // Written by installExtension only after checkPackage passed it.
      localizeManifest(
        r.manifest as Manifest,
        await extensionMessages(r.id, currentLocale()),
      ),
    ),
  );
  const [baseUrl, health, kept, settings] = await Promise.all([
    instancePublicBaseUrl(),
    workerHealth(rows),
    keptData(),
    Promise.all(shown.map(extensionSettingsOf)),
  ]);
  return rows.map((r, i) =>
    installedOf(
      r,
      shown[i],
      baseUrl,
      settings[i],
      health.get(r.id),
      kept.get(r.slug) ?? null,
    ),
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
  settings: readonly SettingChange[] = [],
): Promise<InstalledExtension> {
  await requireExtensions();
  const zip = await readStaged(stagedId);
  const checked = check(zip);
  if (!checked.ok) throw new Error(checked.message);
  const problem = uploadProblem(
    checked.manifest,
    await liveWithSlug(checked.manifest.slug),
  );
  if (problem) throw problem;
  const changes = await checkSettingChanges(checked.manifest, settings);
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
    const judged = await judgeSettings(row.id, changes);
    await getDb().transaction(async (tx) => {
      const changes = decision
        ? await executeOwn(decision, (slug) =>
            applyStorage(tx, storageSchema(slug), declared),
          )
        : await storageChanges(tx, schema, declared);
      if (changes.length) throw storageRefused(m, changes);
      await grantExtensionDefaults(tx, m);
      await writeSettings(tx, judged);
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

/** Switches an installed extension to a staged higher version, checked again from disk; nothing changes until it all succeeds. */
export async function updateExtension(
  stagedId: string,
  fromVersion: string,
): Promise<InstalledExtension> {
  await requireExtensions();
  const zip = await readStaged(stagedId);
  const checked = check(zip);
  if (!checked.ok) throw new Error(checked.message);
  const m = checked.manifest;
  const live = await liveWithSlug(m.slug);
  const problem = uploadProblem(m, live);
  if (problem) throw problem;
  if (!live) throw userError("instance.extensions.notFound");
  if (live.version !== fromVersion) throw updatedMeanwhile(m, live.version);
  if (compareSemver(m.version, live.version) <= 0)
    throw notNewer(m, live.version);
  const declared = declaredTables(checked.contents);
  const schema = storageSchema(m.slug);
  const decision = usesStorage(m, declared)
    ? await judgeDdl(live.id, m, schema, declared, "update")
    : null;
  await getDb().transaction(async (tx) => {
    const locked = await lockInstallation(tx, live.id);
    if (!locked) throw userError("instance.extensions.notFound");
    if (locked.version !== fromVersion)
      throw updatedMeanwhile(m, locked.version);
    // Code and manifest switch together: runs still going finish on the old version.
    await waitForRuns(tx, live.id, live.manifest as Manifest);
    const changes = decision
      ? await executeOwn(decision, (slug) =>
          applyStorage(tx, storageSchema(slug), declared),
        )
      : await storageChanges(tx, schema, declared);
    if (changes.length) throw storageRefused(m, changes, true);
    await switchInstallationVersion(tx, live, m, checked.verified);
    await updateExtensionGrants(tx, live.manifest as Manifest, m);
    // Last, so a failed write rolls the rest back; the worker reads these files on its next run.
    await mkdir(extensionsDir(), { recursive: true });
    await unpackInto(installationDir(live.id), zip, checked.contents);
  });
  await rm(stagedDir(stagedId)!, { recursive: true, force: true }).catch(
    () => {},
  );
  const user = await getCurrentUser();
  await recordActivity(
    "instance",
    activityText("instance.extensionUpdated", {
      name: m.name,
      from: live.version,
      version: m.version,
    }),
    user?.name ?? "",
  );
  const [fresh] = (await listInstallations()).filter((r) => r.id === live.id);
  return (await withHealth([fresh]))[0];
}

/** Every installed extension, newest first. */
export async function listExtensions(): Promise<InstalledExtension[]> {
  await requireExtensions();
  return withHealth(await listInstallations());
}

// Its webhook addresses, failures and data stay the instance admin's.
async function forSettingsOnly(
  rows: ExtensionInstallation[],
): Promise<InstalledExtension[]> {
  return (await withHealth(rows)).map((e) => ({
    ...e,
    worker: null,
    dataBytes: null,
    webhooks: [],
  }));
}

/** The extensions whose settings the caller may change, with nothing else of them to act on. */
export async function listConfigurableExtensions(): Promise<
  InstalledExtension[]
> {
  if (!(await experimentalFeaturesOn())) return [];
  return forSettingsOnly(
    (await listConfigurableInstallations()).filter(hasSettings),
  );
}

/** Whether a person who is no instance admin finds an extension to configure in Settings. */
export async function configuresExtensions(): Promise<boolean> {
  if ((await isInstanceAdmin()) || !(await experimentalFeaturesOn()))
    return false;
  return (await listConfigurableInstallations()).some(hasSettings);
}

const hasSettings = (r: ExtensionInstallation): boolean =>
  Object.keys((r.manifest as Manifest).settings ?? {}).length > 0;

/** Changes what the extension reads as its settings; a name left out stays as it is. */
export async function setExtensionSettings(
  id: string,
  settings: readonly SettingChange[],
): Promise<InstalledExtension> {
  await requireExperimentalFeature("extensions");
  const row = (await listConfigurableInstallations()).find((r) => r.id === id);
  if (!row) throw userError("instance.extensions.notFound");
  const m = row.manifest as Manifest;
  const judged = await judgeSettings(
    id,
    await checkSettingChanges(m, settings),
  );
  await getDb().transaction((tx) => writeSettings(tx, judged));
  const user = await getCurrentUser();
  await recordActivity(
    "instance",
    activityText("instance.extensionSettingsChanged", { name: m.name }),
    user?.name ?? "",
  );
  const shown = (await isInstanceAdmin()) ? withHealth : forSettingsOnly;
  return (await shown([row]))[0];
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
    activityText("instance.extensionResumed", {
      name: (row.manifest as Manifest).name,
    }),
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
    opts.deleteData && (await keptData()).has(row.slug)
      ? await judgeStorageDrop(id, schema)
      : null;
  await removeInstallation(id);
  await revokeExtensionPermissions(row.slug);
  await rm(installationDir(id), { recursive: true, force: true });
  const { name } = row.manifest as Manifest;
  const user = await getCurrentUser();
  await recordActivity(
    "instance",
    activityText("instance.extensionUninstalled", { name }),
    user?.name ?? "",
  );
  if (drop) await executeOwn(drop, (slug) => deleteKeptData(slug, name));
}
