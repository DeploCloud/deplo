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

import { compareSemver, type Manifest } from "@deplocloud/sdk/manifest";
import {
  checkPackage,
  type CheckName,
  type CheckResult,
} from "@deplocloud/sdk/package";

import { getCurrentUser } from "../../auth/current-user";
import {
  resumeWorker,
  workerHealth,
  type WorkerHealth,
} from "../../extensions/breaker";
import { compatProblem, type CompatProblem } from "../../extensions/compat";
import {
  PACKAGE_FILE,
  installationDir,
  installationFilesPresent,
  stagedDir,
  stagedRoot,
  assetUrl,
} from "../../extensions/files";
import { executeOwn, judgeStorageDrop } from "../../extensions/judge";
import {
  extensionMessages,
  localizeDiff,
  localizeManifest,
  packageMessages,
} from "../../extensions/locales";
import {
  diffManifests,
  quotaOf,
  stagedUserPermission,
  type ManifestDiff,
  type StagedUserPermission,
} from "../../extensions/manifest-diff";
import { bringProfileExtension } from "../../extensions/preinstall";
import { approvedDestinations } from "../../extensions/settings";
import type { Signer } from "../../extensions/signing-keys";
import { publicWebhookPath, webhookPath } from "../../extensions/webhooks";
import { getDb } from "../../db/client";
import { activityText } from "../../i18n/activity-text";
import { currentLocale } from "../../i18n/request-locale";
import { userError, UserError } from "../../i18n/user-error";
import { newId } from "../../ids";
import { isInstanceAdmin, requireInstanceAdmin } from "../../membership";
import { DEPLO_VERSION } from "../../version";
import { recordActivity } from "../activity";
import {
  declaredTables,
  installChecked,
  storageRefused,
  updateChecked,
} from "./install";
import {
  listConfigurableInstallations,
  listInstallations,
  liveInstallation,
  removeInstallation,
  type ExtensionInstallation,
} from "./installations";
import { uploadsUnavailable } from "../beta-features/catalog";
import { betaFeatureOn, requireBetaFeature } from "../beta-features/settings";
import {
  checkSettingChanges,
  extensionSettingsOf,
  judgeSettings,
  writeSettings,
  type ExtensionSetting,
  type SettingChange,
} from "./settings";
import type { PageArea } from "./pages";
import { assertOriginProfile, isOriginProfile } from "../origin/profile";
import { instancePublicBaseUrl } from "../instance-settings/settings-store";
import { CHECK_NOW_READ } from "../updates/deplo-github";
import { deleteKeptData, keptData } from "./storage/removed";
import { storageDiff, storageSchema } from "./storage/schema";

export const STAGED_TTL_MS = 60 * 60_000;

interface ExtensionSummary {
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
  webhooks: { id: string; label: string; sync: boolean }[];
  // Set when its slug is installed in a lower version: the upload is an update.
  update: StagedUpdate | null;
}

interface StagedUpdate {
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
  // `profile`: the extension of a Deplo with Origin, which Deplo downloads, updates and never lets go.
  origin: "upload" | "profile";
  signedBy: Signer | null;
  // Null for an extension with no worker: nothing of it runs on the server.
  worker: WorkerHealth | null;
  // Null when it has none, or while no file of it is served.
  iconUrl: string | null;
  // What it adds to the panel, and when it works on its own.
  pages: { title: string; area: PageArea }[];
  slots: string[];
  schedules: string[];
  permissions: string[];
  // What its `ext_<slug>` schema takes; null when it keeps no data and no setting.
  dataBytes: number | null;
  // How much of its own data it may keep; null when it asks to keep none.
  quotaMb: number | null;
  settings: ExtensionSetting[];
  // Whoever has the address can call it: only an instance admin reads it.
  webhooks: ExtensionWebhook[];
  // Where staff let it send requests, besides its manifest's hosts and settings; null when its manifest asks for none.
  approvedDestinations: { origin: string; private: boolean }[] | null;
}

interface ExtensionWebhook {
  id: string;
  label: string;
  url: string;
  // The caller waits for the extension's own answer.
  sync: boolean;
  // Its address holds no secret: the extension checks who calls.
  public: boolean;
}

type StageResult =
  | { ok: true; staged: StagedPackage }
  | { ok: false; check: CheckName; message: string; conflict?: true };

async function requireExtensions(): Promise<{ userId: string }> {
  const admin = await requireInstanceAdmin();
  await requireBetaFeature("extensions");
  return admin;
}

/** Uploads, installs and updates by hand: with developer mode off, what is installed keeps running as it is. */
export async function requireExtensionUploads(): Promise<{ userId: string }> {
  const admin = await requireInstanceAdmin();
  const unavailable = await uploadsUnavailable();
  if (unavailable) throw unavailable;
  await requireBetaFeature("extensions");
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

const notNewer = (m: Manifest, installed: string): UserError =>
  userError("instance.extensions.notNewer", {
    name: m.name,
    version: m.version,
    installed,
  });

// Its data, settings and permissions are kept by slug, so on a Deplo with Origin this one is never an upload's.
const ORIGIN_SLUG = "origin";

// Uploads never carry instance actions: neither a package that asks for a profile, signed or not, nor one over the profile's own extension.
async function uploadProblem(
  m: Manifest,
  live: ExtensionInstallation | undefined,
): Promise<UserError | null> {
  if ("profile" in m)
    return userError("instance.extensions.profileOnly", { name: m.name });
  if (live?.origin === "profile")
    return userError("instance.extensions.profileOwned", {
      name: (live.manifest as Manifest).name,
    });
  if (m.slug === ORIGIN_SLUG && (await isOriginProfile()))
    return userError("instance.extensions.slugReserved", { slug: m.slug });
  return null;
}

// Left by a crash, and finished by the next upload. No `updatedAt` is not enough: rows older than that column have none.
const isCutShort = async (live: ExtensionInstallation): Promise<boolean> =>
  !live.updatedAt && !(await installationFilesPresent(live.id, live.version));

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
  await requireExtensionUploads();
  await sweepStaged();
  const checked = check(zip);
  if (!checked.ok)
    return { ok: false, check: checked.check, message: checked.message };
  const m = checked.manifest;
  const row = await liveInstallation(m.slug);
  const problem = await uploadProblem(m, row);
  if (problem)
    return { ok: false, check: "manifest", message: problem.localized };
  const live = row && (await isCutShort(row)) ? undefined : row;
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
      webhooks: (shown.webhooks ?? []).map((w) => ({
        id: w.id,
        label: w.label,
        sync: w.sync ?? false,
      })),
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
  approved: NonNullable<InstalledExtension["approvedDestinations"]>,
  health?: WorkerHealth,
  dataBytes: number | null = null,
): InstalledExtension {
  return {
    id: row.id,
    ...summaryOf(m, row.verified),
    status: row.status as InstalledExtension["status"],
    problem: row.status === "incompatible" ? compatProblem(m) : null,
    installedAt: row.installedAt,
    origin: row.origin as InstalledExtension["origin"],
    signedBy: row.signedBy as Signer | null,
    worker: m.worker ? (health ?? null) : null,
    iconUrl:
      row.status === "active" && m.ui?.icon
        ? assetUrl(row.id, m.version, m.ui.icon)
        : null,
    pages: (m.ui?.pages ?? []).map((p) => ({
      title: p.title,
      area: p.area ?? "team",
    })),
    slots: Object.keys(m.slots ?? {}),
    schedules: (m.schedules ?? []).map((x) => x.cron),
    permissions: [...m.permissions],
    dataBytes,
    quotaMb: m.permissions.includes("storage.write") ? quotaOf(m) : null,
    settings,
    webhooks: (m.webhooks ?? []).map((w) => ({
      id: w.id,
      label: w.label,
      url: `${baseUrl}${w.public ? publicWebhookPath(row.slug, w.id) : webhookPath(row.id, w.id)}`,
      sync: w.sync ?? false,
      public: w.public ?? false,
    })),
    approvedDestinations: m.permissions.includes("net.fetch.approved")
      ? approved
      : null,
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
  const [baseUrl, health, kept, settings, approved] = await Promise.all([
    instancePublicBaseUrl(),
    workerHealth(rows),
    keptData(),
    Promise.all(shown.map(extensionSettingsOf)),
    Promise.all(rows.map((r) => approvedDestinations(r.slug))),
  ]);
  return rows.map((r, i) =>
    installedOf(
      r,
      shown[i],
      baseUrl,
      settings[i],
      approved[i],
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

const UPLOAD = { origin: "upload", signedBy: null } as const;

const personName = async () => (await getCurrentUser())?.name ?? "";

const dropStaged = (stagedId: string) =>
  rm(stagedDir(stagedId)!, { recursive: true, force: true }).catch(() => {});

/** Installs a staged package, checked again from disk: nothing the browser said about it is trusted. */
export async function installExtension(
  stagedId: string,
  settings: readonly SettingChange[] = [],
): Promise<InstalledExtension> {
  const { userId } = await requireExtensionUploads();
  const zip = await readStaged(stagedId);
  const checked = check(zip);
  if (!checked.ok) throw new Error(checked.message);
  const live = await liveInstallation(checked.manifest.slug);
  const problem = await uploadProblem(checked.manifest, live);
  if (problem) throw problem;
  const changes = await checkSettingChanges(checked.manifest, settings);
  const row = await installChecked(
    zip,
    checked,
    changes,
    { ...UPLOAD, userId, actor: await personName() },
    live && (await isCutShort(live)) ? live : undefined,
  );
  await dropStaged(stagedId);
  return (await withHealth([row]))[0];
}

/** Switches an installed extension to a staged higher version, checked again from disk; nothing changes until it all succeeds. */
export async function updateExtension(
  stagedId: string,
  fromVersion: string,
): Promise<InstalledExtension> {
  const { userId } = await requireExtensionUploads();
  const zip = await readStaged(stagedId);
  const checked = check(zip);
  if (!checked.ok) throw new Error(checked.message);
  const m = checked.manifest;
  const live = await liveInstallation(m.slug);
  const problem = await uploadProblem(m, live);
  if (problem) throw problem;
  if (!live) throw userError("instance.extensions.notFound");
  if (
    live.version === fromVersion &&
    compareSemver(m.version, fromVersion) <= 0
  )
    throw notNewer(m, live.version);
  const row = await updateChecked(zip, checked, fromVersion, {
    ...UPLOAD,
    userId,
    actor: await personName(),
  });
  await dropStaged(stagedId);
  return (await withHealth([row]))[0];
}

/** Every installed extension, newest first. */
export async function listExtensions(): Promise<InstalledExtension[]> {
  await requireExtensions();
  return withHealth(await listInstallations());
}

// Its webhook and approved addresses, failures and data stay the instance admin's.
async function forSettingsOnly(
  rows: ExtensionInstallation[],
): Promise<InstalledExtension[]> {
  return (await withHealth(rows)).map((e) => ({
    ...e,
    worker: null,
    pages: [],
    slots: [],
    schedules: [],
    permissions: [],
    dataBytes: null,
    quotaMb: null,
    webhooks: [],
    approvedDestinations: null,
  }));
}

/** The extensions whose settings the caller may change, with nothing else of them to act on. */
export async function listConfigurableExtensions(): Promise<
  InstalledExtension[]
> {
  if (!(await betaFeatureOn("extensions"))) return [];
  return forSettingsOnly(
    (await listConfigurableInstallations()).filter(hasSettings),
  );
}

/** Whether Settings lists Extensions: to an instance admin once there is one or they may upload it, else to who may configure one. */
export async function configuresExtensions(): Promise<boolean> {
  if (!(await betaFeatureOn("extensions"))) return false;
  // shortcut: hidden while empty, always listed once anyone can install one.
  if (await isInstanceAdmin())
    return (
      !(await uploadsUnavailable()) || (await listInstallations()).length > 0
    );
  return (await listConfigurableInstallations()).some(hasSettings);
}

const hasSettings = (r: ExtensionInstallation): boolean =>
  Object.keys((r.manifest as Manifest).settings ?? {}).length > 0;

/** Changes what the extension reads as its settings; a name left out stays as it is. */
export async function setExtensionSettings(
  id: string,
  settings: readonly SettingChange[],
): Promise<InstalledExtension> {
  await requireBetaFeature("extensions");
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

/** The admin's own check, on a Deplo with Origin: the extension in the newest version this Deplo runs, now. */
export async function updateProfileExtension(): Promise<InstalledExtension> {
  await requireExtensions();
  await assertOriginProfile();
  await bringProfileExtension({
    newest: true,
    read: CHECK_NOW_READ,
    actor: await personName(),
  }).catch((e) => {
    throw e instanceof UserError
      ? e
      : userError("instance.extensions.notUpdated", {
          error: e instanceof Error ? e.message : String(e),
        });
  });
  const live = await liveInstallation(ORIGIN_SLUG);
  if (!live) throw userError("instance.extensions.notFound");
  return (await withHealth([live]))[0];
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
  if (row.origin === "profile")
    throw userError("instance.extensions.profileOwned", {
      name: (row.manifest as Manifest).name,
    });
  const schema = storageSchema(row.slug);
  // Judged while the installation is active: no log row, no uninstall and no drop.
  const drop =
    opts.deleteData && (await keptData()).has(row.slug)
      ? await judgeStorageDrop(id, schema)
      : null;
  await removeInstallation(id);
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
