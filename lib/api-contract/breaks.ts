const BETA_NAMES =
  "Experimental features are now beta features, each with its own switch: `betaFeatures` lists them, `setBetaFeature` turns one on or off.";

const HTTPS_ONLY =
  "The panel is only served over https. One on plain http moves by itself after the update, so a proxy in front of it has to reach it over https too.";

// Every API break since the last stable release, with why. The release notes list them under Breaking.
// https://deplo.build/docs/api-reference/stability
export const BREAKS: Record<string, string> = {
  "Field Mutation.setPanelHttps was removed.": HTTPS_ONLY,
  "Field PanelAddressImpact.losesHttps was removed.": HTTPS_ONLY,
  "ExperimentalFeature was removed.": BETA_NAMES,
  "ExperimentalFeatures was removed.": BETA_NAMES,
  "Field MigrationRunItem.targetKind changed type from WorkloadKind to String.":
    "A migration also creates projects, environments, folders and more, and every report naming one failed to load. An app still reads `app` and a database `database`.",
};
