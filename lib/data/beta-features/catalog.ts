import "server-only";

import { developerMode } from "../developer-mode/settings";
import { listInstallations } from "../extensions/installations";
import type { instanceSettings } from "../../db/schema/control-plane/instance";
import { userError, type UserError } from "../../i18n/user-error";

type Row = typeof instanceSettings.$inferSelect;

export interface BetaFeatureUsage {
  // How many things use it right now.
  inUse: number;
  // Why it cannot be turned off right now.
  lockedOn: UserError | null;
}

export interface BetaFeatureDef {
  key: string;
  label: string;
  description: string;
  // The switch of its own in instance_settings.
  column: { [K in keyof Row]: Row[K] extends boolean ? K : never }[keyof Row];
  usage?: () => Promise<BetaFeatureUsage>;
  // Why nobody can turn it on here; while it is off, the panel does not list it either.
  unavailable?: () => Promise<UserError | null>;
}

// The features still in testing, each with its own switch. The panel's copy is in platform.betaFeatures.features.
export const BETA_FEATURES = [
  {
    key: "extensions",
    label: "Extensions",
    description:
      "Upload and install extensions that add features to the panel. Only an instance admin installs them.",
    column: "extensionsEnabled",
    unavailable: uploadsUnavailable,
    // Locked on while one is installed: with the switch off, nothing could uninstall it.
    usage: async () => {
      const all = await listInstallations();
      return {
        inUse: all.length,
        lockedOn: all.some((e) => e.origin === "profile")
          ? userError("instance.extensions.betaProfile")
          : all.length > 0
            ? userError("instance.extensions.betaInUse")
            : null,
      };
    },
  },
] as const satisfies readonly BetaFeatureDef[];

/** 1.0 takes no extension but the one an install with Origin brings: uploads are for who builds them. */
export async function uploadsUnavailable(): Promise<UserError | null> {
  return (await developerMode()).enabled
    ? null
    : userError("instance.extensions.developerOnly");
}

export type BetaFeatureKey = (typeof BETA_FEATURES)[number]["key"];
