const BETA_NAMES =
  "Experimental features are now called beta features: `experimentalFeatures` is `betaFeatures`, `setExperimentalFeatures` is `setBetaFeatures`.";

// Every API break since the last stable release, with why. The release notes list them under Breaking.
// https://deplo.build/docs/api-reference/stability
export const BREAKS: Record<string, string> = {
  "ExperimentalFeature was removed.": BETA_NAMES,
  "ExperimentalFeatures was removed.": BETA_NAMES,
};
