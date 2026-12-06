import { builder } from "../builder";
import {
  listExtensions,
  setExtension,
  type ExtensionState,
} from "@/lib/data/extensions/settings";

const ExtensionRef = builder.objectRef<ExtensionState>("Extension").implement({
  description:
    "An experimental feature an instance admin switches on for the whole instance. Off until switched.",
  fields: (t) => ({
    key: t.exposeString("key"),
    label: t.exposeString("label"),
    description: t.exposeString("description"),
    offConsequence: t.exposeString("offConsequence", {
      description: "What stops working when it goes off while in use.",
    }),
    enabled: t.exposeBoolean("enabled"),
    usage: t.exposeString("usage", {
      nullable: true,
      description: 'What uses it now, e.g. "2 apps"; null when nothing does.',
    }),
    lockedOn: t.exposeString("lockedOn", {
      nullable: true,
      description: "Why it cannot be turned off right now.",
    }),
  }),
});

builder.queryFields((t) => ({
  extensions: t.field({
    type: [ExtensionRef],
    authScopes: { instanceAdmin: true },
    description: "Every Extension this Deplo offers, with its switch.",
    resolve: () => listExtensions(),
  }),
}));

builder.mutationFields((t) => ({
  setExtension: t.field({
    type: ExtensionRef,
    authScopes: { instanceAdmin: true },
    description:
      "Turn an Extension on or off. Off is refused while something still needs it (`lockedOn`).",
    args: {
      key: t.arg.string({ required: true }),
      enabled: t.arg.boolean({ required: true }),
    },
    resolve: (_r, { key, enabled }) => setExtension(key, enabled),
  }),
}));
