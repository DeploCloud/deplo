import { builder } from "../builder";
import {
  installExtension,
  listExtensions,
  resumeExtension,
  setExtensionSettings,
  uninstallExtension,
  updateProfileExtension,
  updateExtension,
  type InstalledExtension,
} from "@/lib/data/extensions/packages";
import {
  deleteRemovedExtensionData,
  listRemovedExtensionData,
  type RemovedExtensionData,
} from "@/lib/data/extensions/storage/removed";
import type { ExtensionSetting } from "@/lib/data/extensions/settings";
import type { CompatProblem, StrandedExtension } from "@/lib/extensions/compat";
import type { WorkerHealth } from "@/lib/extensions/breaker";

const ExtensionStatusEnum = builder.enumType("ExtensionStatus", {
  description: "`incompatible`: this Deplo version cannot run it.",
  values: ["active", "incompatible"] as const,
});

const ExtensionNeedsEnum = builder.enumType("ExtensionNeeds", {
  description:
    "What an extension needs from Deplo: `min` a newer version, `max` an older one, `api` an extension API version Deplo no longer speaks.",
  values: ["min", "max", "api"] as const,
});

const ExtensionOriginEnum = builder.enumType("ExtensionOrigin", {
  description:
    "`profile`: a hosting instance's own extension, which it downloads and updates, and never uninstalls.",
  values: ["upload", "profile"] as const,
});

const ExtensionSignerEnum = builder.enumType("ExtensionSigner", {
  description:
    "`development`: signed for a test build, before the extension had releases of its own; only a test build trusts it.",
  values: ["production", "development"] as const,
});

const ExtensionProblemRef = builder
  .objectRef<CompatProblem>("ExtensionProblem")
  .implement({
    description: "Why a Deplo version cannot run an extension.",
    fields: (t) => ({
      needs: t.field({ type: ExtensionNeedsEnum, resolve: (p) => p.needs }),
      version: t.exposeString("version", {
        description: "The Deplo version, or the API version for `api`.",
      }),
    }),
  });

export const StrandedExtensionRef = builder
  .objectRef<StrandedExtension>("StrandedExtension")
  .implement({
    description: "A working extension the offered Deplo version would stop.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      name: t.exposeString("name"),
      needs: t.field({ type: ExtensionNeedsEnum, resolve: (e) => e.needs }),
      version: t.exposeString("version"),
    }),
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

const ExtensionSettingTypeEnum = builder.enumType("ExtensionSettingType", {
  values: ["string", "secret", "url"] as const,
});

const ExtensionSettingRef = builder
  .objectRef<ExtensionSetting>("ExtensionSetting")
  .implement({
    description:
      "Something the extension asks a person to fill in, one value for the whole instance.",
    fields: (t) => ({
      name: t.exposeString("name"),
      type: t.field({
        type: ExtensionSettingTypeEnum,
        resolve: (s) => s.type,
      }),
      label: t.exposeString("label"),
      required: t.exposeBoolean("required"),
      destination: t.exposeBoolean("destination", {
        description: "The extension sends requests to this address.",
      }),
      set: t.exposeBoolean("set"),
      value: t.exposeString("value", {
        nullable: true,
        description: "Null while not set, and always null for a secret.",
      }),
      allowPrivate: t.exposeBoolean("allowPrivate", {
        description: "This destination may be a private address.",
      }),
    }),
  });

const ExtensionWebhookRef = builder
  .objectRef<InstalledExtension["webhooks"][number]>("ExtensionWebhook")
  .implement({
    description:
      "An address outside services call to reach the extension. Whoever has it can.",
    fields: (t) => ({
      id: t.exposeString("id"),
      label: t.exposeString("label"),
      url: t.exposeString("url"),
      sync: t.exposeBoolean("sync", {
        description:
          "The caller waits for the extension's own answer instead of a 202.",
      }),
      public: t.exposeBoolean("public", {
        description:
          "The address holds no secret: anyone can call it, and the extension checks who does.",
      }),
    }),
  });

const ExtensionDestinationRef = builder
  .objectRef<NonNullable<InstalledExtension["approvedDestinations"]>[number]>(
    "ExtensionDestination",
  )
  .implement({
    description:
      "An address approved from the extension's own pages, for its requests.",
    fields: (t) => ({
      origin: t.exposeString("origin"),
      private: t.exposeBoolean("private", {
        description: "An instance admin let it be a private address.",
      }),
    }),
  });

const ExtensionSettingInput = builder.inputType("ExtensionSettingInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    value: t.string({ description: "Empty or null clears the setting." }),
    allowPrivate: t.boolean({
      description:
        "Let this destination be a private address. This machine and Deplo's own networks stay closed. Defaults to false.",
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
      problem: t.field({
        type: ExtensionProblemRef,
        nullable: true,
        description:
          "Why it is `incompatible`. Null while it is `active`; updating it or Deplo brings it back.",
        resolve: (e) => e.problem,
      }),
      installedAt: t.exposeString("installedAt"),
      origin: t.field({ type: ExtensionOriginEnum, resolve: (e) => e.origin }),
      signedBy: t.field({
        type: ExtensionSignerEnum,
        nullable: true,
        description:
          "The key that signed the extension of a hosting instance. Null for an upload.",
        resolve: (e) => e.signedBy,
      }),
      worker: t.field({
        type: ExtensionWorkerRef,
        nullable: true,
        description: "Null for an extension with no code on the server.",
        resolve: (e) => e.worker,
      }),
      iconUrl: t.exposeString("iconUrl", {
        nullable: true,
        description: "Null when it has no icon or is not active.",
      }),
      dataBytes: t.exposeFloat("dataBytes", {
        nullable: true,
        description:
          "The space its data takes in bytes. Null when it keeps no data and no setting.",
      }),
      settings: t.field({
        type: [ExtensionSettingRef],
        resolve: (e) => e.settings,
      }),
      webhooks: t.field({
        type: [ExtensionWebhookRef],
        resolve: (e) => e.webhooks,
      }),
      approvedDestinations: t.field({
        type: [ExtensionDestinationRef],
        nullable: true,
        description:
          "Null when its manifest does not ask to send requests to approved addresses.",
        resolve: (e) => e.approvedDestinations,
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
      "Beta: The data of every uninstalled extension that was not deleted.",
    resolve: () => listRemovedExtensionData(),
  }),
  extensions: t.field({
    type: [ExtensionRef],
    authScopes: { instanceAdmin: true },
    description:
      "Beta: The extensions installed on this instance, newest first.",
    resolve: () => listExtensions(),
  }),
}));

builder.mutationFields((t) => ({
  installExtension: t.field({
    type: ExtensionRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: Install a package staged by POST /api/extensions/packages, checked again from disk. A staged package expires after an hour.",
    args: {
      stagedId: t.arg.string({ required: true }),
      settings: t.arg({
        type: [ExtensionSettingInput],
        description:
          "The values of its settings. A required one not kept from an earlier install must be here.",
      }),
    },
    resolve: (_r, { stagedId, settings }) =>
      installExtension(stagedId, settings ?? []),
  }),
  setExtensionSettings: t.field({
    type: ExtensionRef,
    authScopes: { loggedIn: true },
    description:
      "Beta: Change an extension's settings. One left out stays as it is. For an instance admin, or a person signed in to the panel whom one gave `ext.<slug>.settings.write`; that person reads no worker, data, webhooks or approved addresses back.",
    args: {
      id: t.arg.id({ required: true }),
      settings: t.arg({ type: [ExtensionSettingInput], required: true }),
    },
    resolve: (_r, { id, settings }) =>
      setExtensionSettings(String(id), settings),
  }),
  updateExtension: t.field({
    type: ExtensionRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: Update an installed extension to a higher version staged by POST /api/extensions/packages, checked again from disk. Nothing changes until it all succeeds.",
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
  updateHostingExtension: t.field({
    type: ExtensionRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: On a hosting Deplo, look for a newer version of its own extension now and install it. Returns the extension as it is after: the same version when there was none.",
    resolve: () => updateProfileExtension(),
  }),
  resumeExtension: t.field({
    type: ExtensionRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: Turn a paused extension back on now, instead of at its next retry.",
    args: { id: t.arg.id({ required: true }) },
    resolve: (_r, { id }) => resumeExtension(String(id)),
  }),
  deleteRemovedExtensionData: t.field({
    type: "Boolean",
    authScopes: { instanceAdmin: true },
    description:
      "Beta: Delete for good the data an uninstalled extension left behind. Returns true.",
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
      "Beta: Uninstall an extension and delete its files. Its data is kept unless deleteData is true. Returns true.",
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
