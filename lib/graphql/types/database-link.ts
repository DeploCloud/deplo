import { builder } from "../builder";
import { DatabaseRef } from "./database";
import { DatabaseTypeEnum } from "./enums";
import {
  appNewDatabase,
  createDatabaseForApp,
  type AppNewDatabase,
} from "@/lib/data/databases/create-for-app";
import {
  connectDatabase,
  disconnectDatabase,
  disconnectDatabaseFromAllApps,
} from "@/lib/data/databases/links";
import {
  listDatabaseAppLinks,
  listDatabaseLinkOptionsForApp,
  type AppLinkOption,
  type DatabaseAppLink,
  type DatabaseLinkOption,
} from "@/lib/data/databases/link-options";
import { localizeErrorText } from "@/lib/i18n/error-match";
import { currentLocale } from "@/lib/i18n/request-locale";

const DatabaseReachEnum = builder.enumType("DatabaseReach", {
  description:
    "How an app would reach a database: on its private network, through the " +
    "database's public address, or not at all (and why).",
  values: {
    internal: { value: "internal" },
    public: { value: "public" },
    other_environment: { value: "other-environment" },
    other_server: { value: "other-server" },
    other_team: { value: "other-team" },
  } as const,
});

const DatabaseLinkOptionRef = builder
  .objectRef<DatabaseLinkOption>("DatabaseLinkOption")
  .implement({
    description:
      "A team database seen from one app, with whether it can be connected.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      name: t.exposeString("name"),
      type: t.field({ type: DatabaseTypeEnum, resolve: (d) => d.type }),
      logo: t.exposeString("logo", { nullable: true }),
      place: t.exposeString("place"),
      reach: t.field({ type: DatabaseReachEnum, resolve: (d) => d.reach }),
      hint: t.string({
        nullable: true,
        description:
          "Why it cannot be connected, naming both places and the fix. Null when reachable.",
        resolve: (r) => r.hint && localizeErrorText(currentLocale(), r.hint),
      }),
      connectedKeys: t.exposeStringList("connectedKeys", {
        description: "This app's variables already connected to it.",
      }),
    }),
  });

const AppLinkOptionRef = builder
  .objectRef<AppLinkOption>("AppLinkOption")
  .implement({
    description: "An app the viewer may connect a database to.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      name: t.exposeString("name"),
      slug: t.exposeString("slug"),
      logo: t.exposeString("logo", { nullable: true }),
      place: t.exposeString("place"),
      reach: t.field({ type: DatabaseReachEnum, resolve: (a) => a.reach }),
      hint: t.string({
        nullable: true,
        description:
          "Why it cannot be connected, naming both places and the fix. Null when reachable.",
        resolve: (r) => r.hint && localizeErrorText(currentLocale(), r.hint),
      }),
    }),
  });

const DatabaseAppLinkRef = builder
  .objectRef<DatabaseAppLink>("DatabaseAppLink")
  .implement({
    description: "A variable of an app whose value comes from this database.",
    fields: (t) => ({
      appId: t.exposeID("appId"),
      appName: t.exposeString("appName"),
      appSlug: t.exposeString("appSlug"),
      key: t.exposeString("key", {
        description: "Empty without manage_env on the app.",
      }),
      canManage: t.exposeBoolean("canManage"),
      environmentId: t.exposeID("environmentId", {
        nullable: true,
        description: "The Environment the app is in, null outside any.",
      }),
      reach: t.field({ type: DatabaseReachEnum, resolve: (l) => l.reach }),
      hint: t.string({
        nullable: true,
        description:
          "Why it cannot be connected, naming both places and the fix. Null when reachable.",
        resolve: (r) => r.hint && localizeErrorText(currentLocale(), r.hint),
      }),
    }),
  });

const DatabaseAppLinksRef = builder
  .objectRef<{ links: DatabaseAppLink[]; apps: AppLinkOption[] }>(
    "DatabaseAppLinks",
  )
  .implement({
    fields: (t) => ({
      links: t.field({ type: [DatabaseAppLinkRef], resolve: (r) => r.links }),
      apps: t.field({
        type: [AppLinkOptionRef],
        description: "Apps the viewer may connect it to.",
        resolve: (r) => r.apps,
      }),
    }),
  });

const DedicatedIpHintRef = builder
  .objectRef<{ upgradeUrl: string | null }>("DedicatedIpHint")
  .implement({
    description:
      "Hosting: publishing needs an address of the team's own on that server, and it holds none there.",
    fields: (t) => ({
      upgradeUrl: t.exposeString("upgradeUrl", {
        nullable: true,
        description: "The team's bigger plan, when its provider set one.",
      }),
    }),
  });

const AppNewDatabaseRef = builder
  .objectRef<AppNewDatabase>("AppNewDatabase")
  .implement({
    description:
      "Where a database created from an app's variables goes: always the app's " +
      "own server and Environment, so the app reaches it.",
    fields: (t) => ({
      appName: t.exposeString("appName"),
      appLogo: t.exposeString("appLogo", { nullable: true }),
      serverId: t.exposeID("serverId"),
      place: t.exposeString("place", {
        description: "The app's server, by name.",
      }),
      environment: t.exposeString("environment", {
        nullable: true,
        description: '"Project / Environment", null outside any.',
      }),
      canExposePorts: t.exposeBoolean("canExposePorts"),
      needsDedicatedIp: t.field({
        type: DedicatedIpHintRef,
        nullable: true,
        resolve: (r) => r.needsDedicatedIp,
      }),
    }),
  });

const CreateDatabaseForAppInputType = builder.inputType(
  "CreateDatabaseForAppInput",
  {
    fields: (t) => ({
      name: t.string({ required: true }),
      type: t.field({ type: DatabaseTypeEnum, required: true }),
      version: t.string({ required: true }),
      username: t.string({ required: false }),
      dbName: t.string({ required: false }),
      password: t.string({ required: false }),
      exposedPublicly: t.boolean({ required: false }),
      exposedPort: t.int({ required: false }),
    }),
  },
);

builder.queryFields((t) => ({
  appNewDatabase: t.field({
    type: AppNewDatabaseRef,
    nullable: true,
    authScopes: { loggedIn: true },
    description:
      "Where a database created for this app would go. Null without " +
      "create_databases, or manage_env and reveal_secrets on the app.",
    args: { appId: t.arg.id({ required: true }) },
    resolve: (_r, { appId }) => appNewDatabase(appId),
  }),
  appDatabaseOptions: t.field({
    type: [DatabaseLinkOptionRef],
    authScopes: { capability: "manage_env" },
    description:
      "The team's databases seen from one app, reachable ones first. Empty " +
      "without manage_env on the app or a role that reaches the whole team.",
    args: { appId: t.arg.id({ required: true }) },
    resolve: (_r, { appId }) => listDatabaseLinkOptionsForApp(appId),
  }),
  databaseAppLinks: t.field({
    type: DatabaseAppLinksRef,
    nullable: true,
    authScopes: { loggedIn: true },
    description:
      "Which apps a database is connected to, and which it could be.",
    args: { databaseId: t.arg.id({ required: true }) },
    resolve: (_r, { databaseId }) => listDatabaseAppLinks(databaseId),
  }),
}));

builder.mutationFields((t) => ({
  createDatabaseForApp: t.field({
    type: DatabaseRef,
    authScopes: { capability: "create_databases" },
    description:
      "Create a database on the app's own server and Environment, " +
      "and connect it as `key`. Needs create_databases, and manage_env and " +
      "reveal_secrets on the app; refused before anything is created.",
    args: {
      appId: t.arg.id({ required: true }),
      key: t.arg.string({ required: true }),
      input: t.arg({ type: CreateDatabaseForAppInputType, required: true }),
    },
    resolve: (_r, { appId, key, input }) =>
      createDatabaseForApp({
        appId,
        key,
        name: input.name,
        type: input.type,
        version: input.version,
        username: input.username ?? undefined,
        dbName: input.dbName ?? undefined,
        password: input.password ?? undefined,
        exposedPublicly: input.exposedPublicly ?? undefined,
        exposedPort: input.exposedPort ?? undefined,
      }),
  }),
  connectDatabase: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_env" },
    description:
      "Give an app a variable whose value is this database's connection string, " +
      "derived again at every deploy so a password change follows on its own. " +
      "Replaces a variable of that name. Production only. Needs manage_env and " +
      "reveal_secrets on the app; refused when the app cannot reach the database.",
    args: {
      appId: t.arg.id({ required: true }),
      databaseId: t.arg.id({ required: true }),
      key: t.arg.string({ required: true }),
    },
    resolve: async (_r, args) => {
      await connectDatabase(args);
      return true;
    },
  }),
  disconnectDatabase: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_env" },
    description:
      "Stop every variable of the app that comes from this database following it. " +
      "They keep the value they resolve to now.",
    args: {
      appId: t.arg.id({ required: true }),
      databaseId: t.arg.id({ required: true }),
    },
    resolve: async (_r, args) => {
      await disconnectDatabase(args);
      return true;
    },
  }),
  disconnectDatabaseFromAllApps: t.field({
    type: "Int",
    authScopes: { capability: "manage_env" },
    description:
      "Disconnect a database from every app connected to it, so its environment " +
      "can change. Refused before any change unless you have manage_env on all of " +
      "them. Their variables keep the value they resolve to now. Returns how many apps.",
    args: { databaseId: t.arg.id({ required: true }) },
    resolve: (_r, { databaseId }) => disconnectDatabaseFromAllApps(databaseId),
  }),
}));
