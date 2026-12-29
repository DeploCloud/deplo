import { builder } from "../../builder";
import { AppRef, reloadApp } from "./app-object";
import {
  getStoreApp,
  getStoreAppMatch,
  STORE_UPDATE_PHASES,
  STORE_UPDATE_STATUSES,
  type StoreApp,
  type StoreAppLast,
  type StoreAppMatch,
  type StoreAppNext,
} from "@/lib/data/app-store/read";
import {
  customizeStoreApp,
  manageStoreApp,
  setStoreAppAutoUpdate,
} from "@/lib/data/app-store/settings";
import { NEXT_BLOCKED } from "@/lib/data/app-store/hops";
import { goBackStoreApp, updateStoreApp } from "@/lib/data/app-store/update";
import { currentLocale } from "@/lib/i18n/request-locale";

const StatusEnum = builder.enumType("AppStoreUpdateStatus", {
  description:
    "How an update from the App Store ended: `failed` and `undone` mean the version from before runs again.",
  values: STORE_UPDATE_STATUSES,
});

const PhaseEnum = builder.enumType("AppStoreUpdatePhase", {
  description:
    "What a running update is doing. On a failed one, `restoring` means its data could not be put back yet: the copy is kept, and goBackStoreApp tries again.",
  values: STORE_UPDATE_PHASES,
});

const BlockedEnum = builder.enumType("AppStoreNextBlocked", {
  description:
    "Why no version is on offer though the app may not be up to date: `silent` when the App Store does not answer, `needs_newer_deplo` when the next version needs a newer Deplo, `missing` when the App Store lacks the version in between.",
  values: NEXT_BLOCKED,
});

const NextRef = builder.objectRef<StoreAppNext>("AppStoreNext").implement({
  description: "The version updateStoreApp installs next.",
  fields: (t) => ({
    release: t.exposeInt("release"),
    version: t.exposeString("version"),
    publishedAt: t.exposeString("publishedAt"),
    security: t.exposeBoolean("security", {
      description:
        "True when it fixes a flaw, or a version before it does that failed on this app and is passed over.",
    }),
    needsYou: t.exposeBoolean("needsYou", {
      description:
        "True when it is never installed by itself: `message` says what to know first.",
    }),
    message: t.string({
      nullable: true,
      resolve: (n) => n.message?.[currentLocale()] ?? null,
    }),
    autoFrom: t.exposeString("autoFrom", {
      nullable: true,
      description:
        "From when Deplo may install it by itself, at night; null when it will not.",
    }),
  }),
});

const LastRef = builder.objectRef<StoreAppLast>("AppStoreUpdate").implement({
  description: "One update of an app from the App Store.",
  fields: (t) => ({
    id: t.exposeID("id"),
    status: t.field({ type: StatusEnum, resolve: (u) => u.status }),
    phase: t.field({
      type: PhaseEnum,
      nullable: true,
      resolve: (u) => u.phase,
    }),
    fromVersion: t.exposeString("fromVersion"),
    toVersion: t.exposeString("toVersion"),
    error: t.exposeString("error", { nullable: true }),
    automatic: t.exposeBoolean("automatic"),
    startedAt: t.exposeString("startedAt"),
    finishedAt: t.exposeString("finishedAt", { nullable: true }),
    canGoBack: t.exposeBoolean("canGoBack", {
      description:
        "Whether goBackStoreApp can put back the version and the data of before this update. The copy is kept for 7 days.",
    }),
  }),
});

const StoreRef = builder.objectRef<StoreApp>("AppStore").implement({
  description:
    "How an app follows the App Store, which then owns its compose file.",
  fields: (t) => ({
    templateSlug: t.exposeString("templateSlug"),
    variantSlug: t.exposeString("variantSlug"),
    release: t.exposeInt("release"),
    version: t.exposeString("version"),
    autoUpdate: t.exposeBoolean("autoUpdate", {
      description: "Whether Deplo installs its updates by itself.",
    }),
    next: t.field({
      type: NextRef,
      nullable: true,
      description:
        "Null when the app is up to date, or when `nextBlocked` says why none is on offer.",
      resolve: (s) => s.next,
    }),
    nextBlocked: t.field({
      type: BlockedEnum,
      nullable: true,
      resolve: (s) => s.nextBlocked,
    }),
    notCopied: t.exposeStringList("notCopied", {
      nullable: true,
      description:
        "The databases and server folders this app writes to that the copy made before an update leaves out: going back does not put them back, so such an app is never updated by itself.",
    }),
    last: t.field({
      type: LastRef,
      nullable: true,
      description: "The last update, running or ended; null before the first.",
      resolve: (s) => s.last,
    }),
  }),
});

const MatchRef = builder.objectRef<StoreAppMatch>("AppStoreMatch").implement({
  description: "A version in the App Store that an app runs unchanged.",
  fields: (t) => ({
    templateSlug: t.exposeString("templateSlug"),
    variantSlug: t.exposeString("variantSlug"),
    release: t.exposeInt("release"),
    version: t.exposeString("version"),
  }),
});

builder.objectFields(AppRef, (t) => ({
  store: t.field({
    type: StoreRef,
    nullable: true,
    description:
      "Set when Deplo keeps this app updated from the App Store; `compose` is then null.",
    resolve: (app) => getStoreApp(app.id),
  }),
  storeMatch: t.field({
    type: MatchRef,
    nullable: true,
    description:
      "Set when manageStoreApp could let Deplo keep this app updated: its compose is a version of the App Store, unchanged.",
    resolve: (app) => getStoreAppMatch(app.id),
  }),
}));

builder.mutationFields((t) => ({
  updateStoreApp: t.field({
    type: AppRef,
    authScopes: { capability: "deploy_apps" },
    description:
      "Update an app to the newest version in the App Store, one safe step at a time, each with a copy of its data first. Returns at once: follow `store.last`.",
    args: { appId: t.arg.id({ required: true }) },
    resolve: async (_r, { appId }) => {
      await updateStoreApp(appId);
      return reloadApp(appId);
    },
  }),
  goBackStoreApp: t.field({
    type: AppRef,
    authScopes: { capability: "restore_backups" },
    description:
      "Put back the version and the data an app had before its last update; what was written since is lost. Returns at once: follow `store.last`.",
    args: { appId: t.arg.id({ required: true }) },
    resolve: async (_r, { appId }) => {
      await goBackStoreApp(appId);
      return reloadApp(appId);
    },
  }),
  setStoreAppAutoUpdate: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    description:
      "Turn the automatic updates of an app from the App Store on or off.",
    args: {
      appId: t.arg.id({ required: true }),
      enabled: t.arg.boolean({ required: true }),
    },
    resolve: async (_r, { appId, enabled }) => {
      await setStoreAppAutoUpdate(appId, enabled);
      return reloadApp(appId);
    },
  }),
  customizeStoreApp: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    description:
      "Take over an app from the App Store: its compose file becomes yours to change, and its updates stop.",
    args: { appId: t.arg.id({ required: true }) },
    resolve: async (_r, { appId }) => {
      await customizeStoreApp(appId);
      return reloadApp(appId);
    },
  }),
  manageStoreApp: t.field({
    type: AppRef,
    authScopes: { capability: "configure_apps" },
    description:
      "Let Deplo keep an app updated from the App Store. Refused unless `storeMatch` is set.",
    args: { appId: t.arg.id({ required: true }) },
    resolve: async (_r, { appId }) => {
      await manageStoreApp(appId);
      return reloadApp(appId);
    },
  }),
}));
