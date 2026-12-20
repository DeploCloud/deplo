import { builder } from "../builder";
import {
  installExtension,
  listExtensions,
  resumeExtension,
  uninstallExtension,
  updateExtension,
  type InstalledExtension,
} from "@/lib/data/extension-packages";
import {
  deleteRemovedExtensionData,
  listRemovedExtensionData,
  type RemovedExtensionData,
} from "@/lib/data/extension-storage/removed";
import type { WorkerHealth } from "@/lib/extensions/breaker";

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

const WorkerStateEnum = builder.enumType("ExtensionWorkerState", {
  description:
    "`error`: its last run failed. `paused`: it failed too often and waits until `pausedUntil`.",
  values: ["running", "error", "paused"] as const,
});

const ExtensionWorkerRef = builder
  .objectRef<WorkerHealth>("ExtensionWorker")
  .implement({
    description: "How the extension's code on the server is doing.",
    fields: (t) => ({
      state: t.field({ type: WorkerStateEnum, resolve: (w) => w.state }),
      lastError: t.exposeString("lastError", { nullable: true }),
      lastErrorAt: t.exposeString("lastErrorAt", { nullable: true }),
      pausedUntil: t.exposeString("pausedUntil", {
        nullable: true,
        description: "When it tries again on its own; set only while paused.",
      }),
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
      worker: t.field({
        type: ExtensionWorkerRef,
        nullable: true,
        description: "Null for an extension with no code on the server.",
        resolve: (e) => e.worker,
      }),
      dataBytes: t.exposeFloat("dataBytes", {
        nullable: true,
        description:
          "The space its data takes in bytes. Null when it keeps no data.",
      }),
    }),
  });

const RemovedExtensionDataRef = builder
  .objectRef<RemovedExtensionData>("RemovedExtensionData")
  .implement({
    description:
      "The data an uninstalled extension left behind. Installing the same extension again finds it.",
    fields: (t) => ({
      slug: t.exposeID("slug", { nullable: false }),
      name: t.exposeString("name", {
        description: "The name of its last installation, or its slug.",
      }),
      bytes: t.exposeFloat("bytes"),
      removedAt: t.exposeString("removedAt", { nullable: true }),
    }),
  });

builder.queryFields((t) => ({
  removedExtensionData: t.field({
    type: [RemovedExtensionDataRef],
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: The data of every uninstalled extension that was not deleted.",
    resolve: () => listRemovedExtensionData(),
  }),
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
  updateExtension: t.field({
    type: ExtensionRef,
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: Update an installed extension to a higher version staged by POST /api/extensions/packages, checked again from disk. Nothing changes until it all succeeds.",
    args: {
      stagedId: t.arg.string({ required: true }),
      fromVersion: t.arg.string({
        required: true,
        description:
          "The installed version the update was staged against; refused if it changed since.",
      }),
    },
    resolve: (_r, { stagedId, fromVersion }) =>
      updateExtension(stagedId, fromVersion),
  }),
  resumeExtension: t.field({
    type: ExtensionRef,
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: Turn a paused extension back on now, instead of at its next retry.",
    args: { id: t.arg.id({ required: true }) },
    resolve: (_r, { id }) => resumeExtension(String(id)),
  }),
  deleteRemovedExtensionData: t.field({
    type: "Boolean",
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: Delete for good the data an uninstalled extension left behind. Returns true.",
    args: { slug: t.arg.id({ required: true }) },
    resolve: async (_r, { slug }) => {
      await deleteRemovedExtensionData(String(slug));
      return true;
    },
  }),
  uninstallExtension: t.field({
    type: "Boolean",
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: Uninstall an extension and delete its files. Its data is kept unless deleteData is true. Returns true.",
    args: {
      id: t.arg.id({ required: true }),
      deleteData: t.arg.boolean({
        description: "Delete the extension's data for good. Defaults to false.",
      }),
    },
    resolve: async (_r, { id, deleteData }) => {
      await uninstallExtension(String(id), { deleteData: deleteData === true });
      return true;
    },
  }),
}));
