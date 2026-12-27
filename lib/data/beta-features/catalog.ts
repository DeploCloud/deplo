import "server-only";

import { listInstallations } from "../extension-installations";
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
}

// The features still in testing, each with its own switch. The panel's copy is in platform.betaFeatures.features.
export const BETA_FEATURES = [
  {
    key: "extensions",
    label: "Extensions",
    description:
      "Upload and install extensions that add features to the panel. Only an instance admin installs them.",
    column: "extensionsEnabled",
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

export type BetaFeatureKey = (typeof BETA_FEATURES)[number]["key"];
