import { builder } from "../builder";
import {
  installExtension,
  listExtensions,
  uninstallExtension,
  type InstalledExtension,
} from "@/lib/data/extension-packages";

const ExtensionStatusEnum = builder.enumType("ExtensionStatus", {
  description: "`incompatible`: this Deplo version cannot run it.",
  values: ["active", "incompatible"] as const,
});

const ExtensionAuthorRef = builder
  .objectRef<InstalledExtension["author"]>("ExtensionAuthor")
  .implement({
    fields: (t) => ({
      name: t.exposeString("name"),
      url: t.exposeString("url", { nullable: true }),
    }),
  });

const ExtensionRef = builder
  .objectRef<InstalledExtension>("Extension")
  .implement({
    description: "An extension installed on this instance.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      slug: t.exposeString("slug"),
      name: t.exposeString("name"),
      version: t.exposeString("version"),
      description: t.exposeString("description"),
      author: t.field({ type: ExtensionAuthorRef, resolve: (e) => e.author }),
      verified: t.exposeBoolean("verified", {
        description:
          "Signed by the marketplace. A package uploaded by hand is not.",
      }),
      status: t.field({ type: ExtensionStatusEnum, resolve: (e) => e.status }),
      installedAt: t.exposeString("installedAt"),
    }),
  });

builder.queryFields((t) => ({
  extensions: t.field({
    type: [ExtensionRef],
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: The extensions installed on this instance, newest first.",
    resolve: () => listExtensions(),
  }),
}));

builder.mutationFields((t) => ({
  installExtension: t.field({
    type: ExtensionRef,
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: Install a package staged by POST /api/extensions/packages, checked again from disk. A staged package expires after an hour.",
    args: { stagedId: t.arg.string({ required: true }) },
    resolve: (_r, { stagedId }) => installExtension(stagedId),
  }),
  uninstallExtension: t.field({
    type: "Boolean",
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: Uninstall an extension and delete its files. Returns true.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await uninstallExtension(String(id));
      return true;
    },
  }),
}));
