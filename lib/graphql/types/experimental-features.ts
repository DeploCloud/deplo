import { builder } from "../builder";
import {
  experimentalFeaturesState,
  setExperimentalFeatures,
  type ExperimentalFeature,
  type ExperimentalFeaturesState,
} from "@/lib/data/experimental-features/settings";

const ExperimentalFeatureRef = builder
  .objectRef<ExperimentalFeature>("ExperimentalFeature")
  .implement({
    description:
      "A feature still in testing that the experimental features switch turns on.",
    fields: (t) => ({
      key: t.exposeString("key"),
      label: t.exposeString("label"),
      description: t.exposeString("description"),
      offConsequence: t.exposeString("offConsequence", {
        description:
          "What stops working when experimental features go off while it is in use.",
      }),
      usage: t.exposeString("usage", {
        nullable: true,
        description: 'What uses it now, e.g. "2 apps"; null when nothing does.',
      }),
      lockedOn: t.exposeString("lockedOn", {
        nullable: true,
        description:
          "Why experimental features cannot be turned off right now.",
      }),
    }),
  });

const ExperimentalFeaturesRef = builder
  .objectRef<ExperimentalFeaturesState>("ExperimentalFeatures")
  .implement({
    description:
      "One instance switch for every feature still in testing. Off until an instance admin turns it on.",
    fields: (t) => ({
      enabled: t.exposeBoolean("enabled"),
      features: t.field({
        type: [ExperimentalFeatureRef],
        resolve: (s) => s.features,
      }),
    }),
  });

builder.queryFields((t) => ({
  experimentalFeatures: t.field({
    type: ExperimentalFeaturesRef,
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: The experimental features switch and the features it turns on.",
    resolve: () => experimentalFeaturesState(),
  }),
}));

builder.mutationFields((t) => ({
  setExperimentalFeatures: t.field({
    type: ExperimentalFeaturesRef,
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: Turn every experimental feature on or off. Off is refused while a feature still needs it (`lockedOn`).",
    args: { enabled: t.arg.boolean({ required: true }) },
    resolve: (_r, { enabled }) => setExperimentalFeatures(enabled),
  }),
}));
