import "server-only";

import { mkdir, rm } from "node:fs/promises";

import {
  type DbSchema,
  type Manifest,
  compareSemver,
  parseDbSchema,
} from "@deplocloud/sdk/manifest";
import type { CheckResult } from "@deplocloud/sdk/package";

import { getDb, type DbTx } from "../db/client";
import {
  extensionsDir,
  installationDir,
  unpackInto,
} from "../extensions/files";
import {
  type Decision,
  executeOwn,
  judgeStorageSchema,
} from "../extensions/judge";
import { diffManifests } from "../extensions/manifest-diff";
import type { Signer } from "../extensions/signing-keys";
import { waitForRuns } from "../extensions/worker-run";
import { activityText, type ActivityText } from "../i18n/activity-text";
import { userError, type UserError } from "../i18n/user-error";
import { recordActivity } from "./activity";
import {
  finishInstallation,
  liveInstallation,
  lockInstallation,
  markInstallationRemoved,
  registerInstallation,
  switchInstallationVersion,
  type ExtensionInstallation,
} from "./extension-installations";
import {
  judgeSettings,
  writeSettings,
  type CheckedChange,
} from "./extension-settings";
import { deleteKeptSettings } from "./extension-storage/removed";
import {
  applyStorage,
  storageChanges,
  storageSchema,
} from "./extension-storage/schema";
import {
  dropExtensionPermissions,
  grantExtensionDefaults,
  updateExtensionGrants,
} from "./roles/extension-grants";

// Ungated: the doors in extension-packages.ts check the instance admin, and the boot runs for nobody.

export type CheckedPackage = CheckResult & { ok: true };

/** Where a package came from and who put it here; `userId` null at boot. */
export interface InstallSource {
  origin: "upload" | "profile";
  signedBy: Signer | null;
  userId: string | null;
  actor: string;
}

// checkPackage already refused a db/schema.json that does not parse.
export function declaredTables(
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

export const storageRefused = (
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

// All of it is kept by slug: the profile's extension is signed, and takes nothing an upload was given under its name.
async function forgetUpload(tx: DbTx, slug: string): Promise<void> {
  await deleteKeptSettings(tx, slug);
  await dropExtensionPermissions(tx, slug);
}

/** Installs a package that passed its checks, or finishes the install `cutShort` left; anything that fails takes the installation back out. */
export async function installChecked(
  zip: Uint8Array,
  checked: CheckedPackage,
  settings: readonly CheckedChange[],
  by: InstallSource,
  cutShort?: ExtensionInstallation,
): Promise<ExtensionInstallation> {
  const m = checked.manifest;
  const source = { manifest: m, verified: checked.verified, ...by };
  const row = cutShort ?? (await registerInstallation(source));
  let finished: ExtensionInstallation | undefined;
  const declared = declaredTables(checked.contents);
  try {
    const schema = storageSchema(m.slug);
    const decision = usesStorage(m, declared)
      ? await judgeDdl(row.id, m, schema, declared)
      : null;
    const judged = await judgeSettings(row.id, settings);
    finished = await getDb().transaction(async (tx) => {
      const done = await finishInstallation(tx, row.id, source);
      if (!done) return undefined;
      const changes = decision
        ? await executeOwn(decision, (slug) =>
            applyStorage(tx, storageSchema(slug), declared),
          )
        : await storageChanges(tx, schema, declared);
      if (changes.length) throw storageRefused(m, changes);
      // It is never uninstalled, so what its slug still holds was an upload's.
      if (by.origin === "profile") await forgetUpload(tx, m.slug);
      await grantExtensionDefaults(tx, m);
      await writeSettings(tx, judged);
      // Last, so a failed write rolls the rest back.
      await mkdir(extensionsDir(), { recursive: true });
      await unpackInto(installationDir(row.id), zip, checked.contents);
      return done;
    });
  } catch (e) {
    await markInstallationRemoved(row.id, { unfinished: true }).catch(() => {});
    // Another panel process may have finished this very install meanwhile.
    const live = await liveInstallation(m.slug).catch(() => null);
    if (live?.id !== row.id)
      await rm(installationDir(row.id), { recursive: true, force: true });
    throw e;
  }
  if (!finished) {
    const live = await liveInstallation(m.slug);
    if (!live) throw userError("instance.extensions.notFound");
    return live;
  }
  await recordActivity(
    "instance",
    activityText("instance.extensionInstalled", {
      name: m.name,
      version: m.version,
    }),
    by.actor,
  );
  return finished;
}

// What an update nobody confirmed lets the extension do that it could not before.
const askedMore = (from: Manifest, to: Manifest): string[] => {
  const { added, asksMoreFor } = diffManifests(from, to, null);
  return [
    ...added.permissions,
    ...asksMoreFor,
    ...added.webhooks.map((w) => `webhook: ${w.id}`),
  ];
};

/** Switches an installed extension to a package that passed its checks; nothing changes until it all succeeds. */
export async function updateChecked(
  zip: Uint8Array,
  checked: CheckedPackage,
  fromVersion: string,
  by: InstallSource,
): Promise<ExtensionInstallation> {
  const m = checked.manifest;
  const live = await liveInstallation(m.slug);
  if (!live) throw userError("instance.extensions.notFound");
  if (live.version !== fromVersion) throw updatedMeanwhile(m, live.version);
  // The doors say it first; read again here, where the row it switches is.
  if (live.origin === "profile" && by.origin !== "profile")
    throw userError("instance.extensions.profileOwned", { name: m.name });
  const installed = live.manifest as Manifest;
  const declared = declaredTables(checked.contents);
  const schema = storageSchema(m.slug);
  const decision = usesStorage(m, declared)
    ? await judgeDdl(live.id, m, schema, declared, "update")
    : null;
  const row = await getDb().transaction(async (tx) => {
    const locked = await lockInstallation(tx, live.id);
    if (!locked) throw userError("instance.extensions.notFound");
    if (locked.version !== fromVersion)
      throw updatedMeanwhile(m, locked.version);
    // Code and manifest switch together: runs still going finish on the old version.
    await waitForRuns(tx, live.id, installed);
    const changes = decision
      ? await executeOwn(decision, (slug) =>
          applyStorage(tx, storageSchema(slug), declared),
        )
      : await storageChanges(tx, schema, declared);
    if (changes.length) throw storageRefused(m, changes, true);
    const switched = await switchInstallationVersion(tx, live, {
      manifest: m,
      verified: checked.verified,
      ...by,
    });
    if (live.origin === by.origin)
      await updateExtensionGrants(tx, installed, m);
    else {
      await forgetUpload(tx, m.slug);
      await grantExtensionDefaults(tx, m);
    }
    // Last, so a failed write rolls the rest back; the worker reads these files on its next run.
    await mkdir(extensionsDir(), { recursive: true });
    await unpackInto(installationDir(live.id), zip, checked.contents);
    return switched;
  });
  const names = { name: m.name, from: fromVersion, version: m.version };
  const said = (text: ActivityText) =>
    recordActivity("instance", text, by.actor);
  if (live.origin !== by.origin)
    await said(
      activityText("instance.extensionUploadReplaced", {
        ...names,
        old: installed.name,
      }),
    );
  // Only the boot goes back a version, from one whose signature this build no longer accepts.
  else if (compareSemver(m.version, fromVersion) < 0)
    await said(activityText("instance.extensionSignerReplaced", names));
  // The same version again only puts its signer or its files right.
  else if (m.version !== fromVersion) {
    const more = by.origin === "profile" ? askedMore(installed, m) : [];
    await said(
      more.length
        ? activityText("instance.extensionUpdatedAdding", {
            ...names,
            permissions: more.join(", "),
          })
        : activityText("instance.extensionUpdated", names),
    );
  }
  return row;
}
