import "server-only";

import { listInstallations } from "../extension-installations";

export interface ExperimentalFeatureUsage {
  // What uses it right now, e.g. "2 apps"; null when nothing does.
  usage: string | null;
  // Why it cannot be turned off right now.
  lockedOn: string | null;
}

export interface ExperimentalFeatureDef {
  key: string;
  label: string;
  description: string;
  // What stops working when it goes off while in use.
  offConsequence: string;
  usage?: () => Promise<ExperimentalFeatureUsage>;
}

// The features still in testing that the experimental features switch turns on.
export const EXPERIMENTAL_FEATURES: readonly ExperimentalFeatureDef[] = [
  {
    key: "extensions",
    label: "Extensions",
    description:
      "Upload and install extensions that add features to the panel. Only an instance admin installs them.",
    offConsequence: "Extensions can no longer be uploaded or installed.",
    // Locked on while one is installed: with the switch off, nothing could uninstall it.
    usage: async () => {
      const all = await listInstallations();
      const n = all.length;
      if (n === 0) return { usage: null, lockedOn: null };
      return {
        usage: n === 1 ? "1 extension" : `${n} extensions`,
        lockedOn: all.some((e) => e.origin === "profile")
          ? "The hosting extension is part of this instance and needs experimental features on."
          : "Uninstall every extension first: an installed extension needs experimental features on.",
      };
    },
  },
];
