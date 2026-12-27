const BETA_NAMES =
  "Experimental features are now called beta features: `experimentalFeatures` is `betaFeatures`, `setExperimentalFeatures` is `setBetaFeatures`.";

const HTTPS_ONLY =
  "The panel is only served over https. One on plain http moves by itself after the update, so a proxy in front of it has to reach it over https too.";

// Every API break since the last stable release, with why. The release notes list them under Breaking.
// https://deplo.build/docs/api-reference/stability
export const BREAKS: Record<string, string> = {
  "Field Mutation.setPanelHttps was removed.": HTTPS_ONLY,
  "Field PanelAddressImpact.losesHttps was removed.": HTTPS_ONLY,
  "ExperimentalFeature was removed.": BETA_NAMES,
  "ExperimentalFeatures was removed.": BETA_NAMES,
};
