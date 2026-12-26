import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { compareSemver } from "@deplocloud/sdk/manifest";

import { PRODUCT } from "../branding/current";
import { recordActivity } from "../data/activity";
import { experimentalFeaturesOn } from "../data/experimental-features/settings";
import { installChecked, updateChecked } from "../data/extension-install";
import { liveInstallation } from "../data/extension-installations";
import { isHostingProfile } from "../data/hosting/profile";
import { activityText } from "../i18n/activity-text";
import { UserError } from "../i18n/user-error";
import { installedFrom } from "./files";
import { checkProfilePackage, trustedSigner } from "./signing-keys";

const PROFILE_SLUG = "hosting";

type Outcome = "skipped" | "current" | "installed" | "updated" | "failed";

const readIfThere = (path: string): Promise<Buffer | null> =>
  readFile(/* turbopackIgnore: true */ path).catch(
    (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    },
  );

/** At every start of a hosting Deplo: installs the extension its image carries, or brings it up to that version. Never throws. */
export async function reconcileProfileExtension(
  dir = /* turbopackIgnore: true */ join(
    /* turbopackIgnore: true */ process.cwd(),
    "extensions",
  ),
): Promise<Outcome> {
  try {
    return await reconcile(dir);
  } catch (e) {
    console.error("[deplo] the hosting extension could not be set up:", e);
    await recordActivity(
      "instance",
      activityText("instance.extensionNotSetUp", {
        error:
          e instanceof UserError
            ? e
            : e instanceof Error
              ? e.message
              : String(e),
      }),
      PRODUCT,
    ).catch(() => {});
    return "failed";
  }
}

async function reconcile(dir: string): Promise<Outcome> {
  if (!(await isHostingProfile()) || !(await experimentalFeaturesOn()))
    return "skipped";
  const zip = await readIfThere(
    join(/* turbopackIgnore: true */ dir, "hosting.depx"),
  );
  if (!zip) {
    // Every instance action is refused to it: someone must hear why it stopped.
    const left = await liveInstallation(PROFILE_SLUG);
    if (left?.origin === "profile" && !trustedSigner(left.signedBy))
      throw new Error(
        `this version of Deplo does not trust the installed ${left.version}, and brings no other`,
      );
    console.warn("[deplo] this build carries no hosting extension");
    return "skipped";
  }
  const devKey = await readIfThere(
    join(/* turbopackIgnore: true */ dir, "hosting.dev.pem"),
  );
  const read = checkProfilePackage(zip, devKey?.toString() ?? null);
  if ("error" in read) throw new Error(read.error);
  const { checked, signedBy } = read;
  const by = {
    origin: "profile",
    signedBy,
    userId: null,
    actor: PRODUCT,
  } as const;
  const { slug, version } = checked.manifest;
  const live = await liveInstallation(slug);
  const cutShort =
    live?.origin === "profile" && !live.updatedAt ? live : undefined;
  if (!live || cutShort) {
    await installChecked(zip, checked, [], by, cutShort);
    return "installed";
  }
  // Any other row gives way, whatever its version: every instance action is refused to it.
  const current = async (row = live) => {
    const newer = compareSemver(version, row.version);
    return (
      row.origin === "profile" &&
      trustedSigner(row.signedBy) &&
      (newer < 0 || (newer === 0 && (await installedFrom(row.id, zip))))
    );
  };
  if (await current()) return "current";
  try {
    await updateChecked(zip, checked, live.version, by);
  } catch (e) {
    // Another panel process starting now may have done it first.
    if (await current(await liveInstallation(slug))) return "current";
    throw e;
  }
  return "updated";
}

/** The key a development build's image brings, to check its own package with; null in a release. */
export async function imageDevKey(): Promise<string | null> {
  const key = await readIfThere(
    /* turbopackIgnore: true */ join(
      /* turbopackIgnore: true */ process.cwd(),
      "extensions/hosting.dev.pem",
    ),
  );
  return key?.toString() ?? null;
}
