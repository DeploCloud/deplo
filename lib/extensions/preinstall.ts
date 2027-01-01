import "server-only";

import { compareSemver } from "@deplocloud/sdk/manifest";

import { PRODUCT } from "../branding/current";
import { recordActivity } from "../data/activity";
import { betaFeatureOn } from "../data/beta-features/settings";
import { installChecked, updateChecked } from "../data/extensions/install";
import {
  liveInstallation,
  type ExtensionInstallation,
} from "../data/extensions/installations";
import { isHostingProfile } from "../data/hosting/profile";
import { withKeyedLock } from "../data/keyed-mutex";
import { BACKGROUND_READ, type DeploRead } from "../data/updates/deplo-github";
import { canaryReleasesEnabled } from "../data/updates/release-channel";
import { activityText } from "../i18n/activity-text";
import { UserError } from "../i18n/user-error";
import { compatProblem } from "./compat";
import { installationFilesPresent } from "./files";
import {
  downloadVersion,
  publishedVersions,
  ReleasesUnreachable,
} from "./profile-releases";
import { checkProfilePackage, trustedSigner } from "./signing-keys";

const PROFILE_SLUG = "hosting";
const MOST_TRIED = 5;

type Outcome = "skipped" | "current" | "installed" | "updated" | "failed";

interface Wanted {
  /** Also a version above one that works; otherwise only one missing or unable to run is set right. */
  newest?: boolean;
  /** Left out: as the instance takes Deplo's own. */
  prereleases?: boolean;
  read?: DeploRead;
  actor?: string;
}

// What does not fit this build never will, and a failure every five minutes is news once.
const unfit = new Set<string>();
let said = "";

export function __resetProfileExtensionForTest(): void {
  unfit.clear();
  said = "";
}

/** The newest of these versions this Deplo can run, downloaded and with a signature it trusts. */
async function newestFitting(versions: string[]) {
  for (const version of versions
    .filter((v) => !unfit.has(v))
    .slice(0, MOST_TRIED)) {
    const zip = await downloadVersion(version);
    const read = checkProfilePackage(zip);
    if ("error" in read) {
      if (!read.newer) throw new Error(`${version}: ${read.error}`);
      console.warn(`[deplo] hosting extension ${version}: ${read.error}`);
      unfit.add(version);
      continue;
    }
    const { manifest } = read.checked;
    // Or an old package, signed as it is, could pass for a new version.
    if (manifest.slug !== PROFILE_SLUG || manifest.version !== version)
      throw new Error(
        `the release ${version} holds ${manifest.slug} ${manifest.version}`,
      );
    if (!compatProblem(manifest)) return { zip, checked: read.checked };
    unfit.add(version);
  }
  return null;
}

const ours = (row: ExtensionInstallation | undefined): boolean =>
  row?.origin === "profile" &&
  row.updatedAt !== null &&
  trustedSigner(row.signedBy);

/** Installs a hosting Deplo's own extension from its releases, or updates it; throws when it cannot. */
export async function bringProfileExtension({
  newest = false,
  prereleases,
  read = BACKGROUND_READ,
  actor = PRODUCT,
}: Wanted = {}): Promise<Outcome> {
  if (!(await isHostingProfile()) || !(await betaFeatureOn("extensions")))
    return "skipped";
  return withKeyedLock("profile-extension", async () => {
    const live = await liveInstallation(PROFILE_SLUG);
    // Any other row gives way, whatever its version: every instance action is refused to it.
    const own = ours(live) ? live : undefined;
    const whole =
      !!own && (await installationFilesPresent(own.id, own.version));
    const works = whole && own.status === "active";
    if (works && !newest) return "current";

    let found: Awaited<ReturnType<typeof newestFitting>>;
    try {
      const versions = await publishedVersions(
        read,
        prereleases ?? (await canaryReleasesEnabled()),
      );
      found = await newestFitting(
        versions.filter((v) => {
          const above = own ? compareSemver(v, own.version) : 1;
          return above > 0 || (above === 0 && !whole);
        }),
      );
    } catch (e) {
      if (!works || read.priority === "person") throw e;
      if (!(e instanceof ReleasesUnreachable)) throw e;
      console.warn("[deplo] the hosting extension was not checked:", e.message);
      return "current";
    }
    if (!found) {
      // One this Deplo stopped waits for a release that fits: its own Activity said so.
      if (whole) return "current";
      throw new Error("no release of it runs on this version");
    }

    const { zip, checked } = found;
    const by = {
      origin: "profile",
      signedBy: "production",
      userId: null,
      actor,
    } as const;
    const { version } = checked.manifest;
    try {
      if (!live || (live.origin === "profile" && !live.updatedAt)) {
        await installChecked(zip, checked, [], by, live);
        return "installed";
      }
      await updateChecked(zip, checked, live.version, by);
      return "updated";
    } catch (e) {
      // Another panel process, as during an update of Deplo, may have done it first.
      const now = await liveInstallation(PROFILE_SLUG);
      if (
        ours(now) &&
        now!.version === version &&
        (await installationFilesPresent(now!.id, version))
      )
        return "current";
      throw e;
    }
  });
}

/** `bringProfileExtension` for work nobody asked for: never throws, and the Activity says once why it failed. */
export async function reconcileProfileExtension(
  wanted?: Wanted,
): Promise<Outcome> {
  try {
    const outcome = await bringProfileExtension(wanted);
    said = "";
    return outcome;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (why === said) return "failed";
    said = why;
    console.error("[deplo] the hosting extension could not be set up:", e);
    await recordActivity(
      "instance",
      activityText("instance.extensionNotSetUp", {
        error: e instanceof UserError ? e : why,
      }),
      PRODUCT,
    ).catch(() => {});
    return "failed";
  }
}
