import "server-only";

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

// The features still in testing that the experimental features switch turns on; empty while none is.
export const EXPERIMENTAL_FEATURES: readonly ExperimentalFeatureDef[] = [];
