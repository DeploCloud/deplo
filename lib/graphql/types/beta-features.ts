import { builder } from "../builder";
import {
  betaFeaturesState,
  setBetaFeatures,
  type BetaFeature,
  type BetaFeaturesState,
} from "@/lib/data/beta-features/settings";

const BetaFeatureRef = builder.objectRef<BetaFeature>("BetaFeature").implement({
  description:
    "A feature still in testing that the beta features switch turns on.",
  fields: (t) => ({
    key: t.exposeString("key"),
    label: t.exposeString("label"),
    description: t.exposeString("description"),
    offConsequence: t.exposeString("offConsequence", {
      description:
        "What stops working when beta features go off while it is in use.",
    }),
    usage: t.exposeString("usage", {
      nullable: true,
      description: 'What uses it now, e.g. "2 apps"; null when nothing does.',
    }),
    lockedOn: t.exposeString("lockedOn", {
      nullable: true,
      description: "Why beta features cannot be turned off right now.",
    }),
  }),
});

const BetaFeaturesRef = builder
  .objectRef<BetaFeaturesState>("BetaFeatures")
  .implement({
    description:
      "One instance switch for every feature still in testing. Off until an instance admin turns it on.",
    fields: (t) => ({
      enabled: t.exposeBoolean("enabled"),
      features: t.field({
        type: [BetaFeatureRef],
        resolve: (s) => s.features,
      }),
    }),
  });

builder.queryFields((t) => ({
  betaFeatures: t.field({
    type: BetaFeaturesRef,
    authScopes: { instanceAdmin: true },
    description: "Beta: The beta features switch and the features it turns on.",
    resolve: () => betaFeaturesState(),
  }),
}));

builder.mutationFields((t) => ({
  setBetaFeatures: t.field({
    type: BetaFeaturesRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: Turn every beta feature on or off. Off is refused while a feature still needs it (`lockedOn`).",
    args: { enabled: t.arg.boolean({ required: true }) },
    resolve: (_r, { enabled }) => setBetaFeatures(enabled),
  }),
}));
