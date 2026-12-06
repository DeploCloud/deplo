import { builder } from "../builder";
import {
  extensionsState,
  setExtensions,
  type ExtensionFeature,
  type ExtensionsState,
} from "@/lib/data/extensions/settings";

const ExtensionFeatureRef = builder
  .objectRef<ExtensionFeature>("ExtensionFeature")
  .implement({
    description:
      "A feature still in testing that the Extensions switch turns on.",
    fields: (t) => ({
      key: t.exposeString("key"),
      label: t.exposeString("label"),
      description: t.exposeString("description"),
      offConsequence: t.exposeString("offConsequence", {
        description:
          "What stops working when Extensions go off while it is in use.",
      }),
      usage: t.exposeString("usage", {
        nullable: true,
        description: 'What uses it now, e.g. "2 apps"; null when nothing does.',
      }),
      lockedOn: t.exposeString("lockedOn", {
        nullable: true,
        description: "Why Extensions cannot be turned off right now.",
      }),
    }),
  });

const ExtensionsRef = builder
  .objectRef<ExtensionsState>("Extensions")
  .implement({
    description:
      "One instance switch for every feature still in testing. Off until an instance admin turns it on.",
    fields: (t) => ({
      enabled: t.exposeBoolean("enabled"),
      features: t.field({
        type: [ExtensionFeatureRef],
        resolve: (s) => s.features,
      }),
    }),
  });

builder.queryFields((t) => ({
  extensions: t.field({
    type: ExtensionsRef,
    authScopes: { instanceAdmin: true },
    description: "The Extensions switch and the features it turns on.",
    resolve: () => extensionsState(),
  }),
}));

builder.mutationFields((t) => ({
  setExtensions: t.field({
    type: ExtensionsRef,
    authScopes: { instanceAdmin: true },
    description:
      "Turn every Extension on or off. Off is refused while a feature still needs it (`lockedOn`).",
    args: { enabled: t.arg.boolean({ required: true }) },
    resolve: (_r, { enabled }) => setExtensions(enabled),
  }),
}));
