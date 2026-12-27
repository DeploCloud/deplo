import { builder } from "../builder";
import {
  listBetaFeatures,
  setBetaFeature,
  type BetaFeature,
} from "@/lib/data/beta-features/settings";

const BetaFeatureRef = builder.objectRef<BetaFeature>("BetaFeature").implement({
  description:
    "A feature still in testing, with a switch of its own. Off until an instance admin turns it on.",
  fields: (t) => ({
    key: t.exposeString("key"),
    label: t.exposeString("label"),
    description: t.exposeString("description"),
    enabled: t.exposeBoolean("enabled"),
    inUse: t.exposeInt("inUse", {
      description:
        "How many things use it now, such as the extensions installed.",
    }),
    lockedOn: t.exposeString("lockedOn", {
      nullable: true,
      description: "Why it cannot be turned off right now.",
    }),
  }),
});

builder.queryFields((t) => ({
  betaFeatures: t.field({
    type: [BetaFeatureRef],
    authScopes: { instanceAdmin: true },
    description: "Beta: The features still in testing, each with its switch.",
    resolve: () => listBetaFeatures(),
  }),
}));

builder.mutationFields((t) => ({
  setBetaFeature: t.field({
    type: BetaFeatureRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: Turn one beta feature on or off. Off is refused while something still needs it (`lockedOn`).",
    args: {
      key: t.arg.string({ required: true }),
      enabled: t.arg.boolean({ required: true }),
    },
    resolve: (_r, { key, enabled }) => setBetaFeature(key, enabled),
  }),
}));
