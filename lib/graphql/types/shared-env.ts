import { builder } from "../builder";
import { EnvTargetEnum } from "./enums";
import { EnvVarTypeEnum, VarAuthorRef } from "./env";
import { setSharedVarAppLink } from "@/lib/data/shared-vars/app-links";
import {
  listSharedVarsForApp,
  type AppSharedVarDTO,
} from "@/lib/data/shared-vars/app-view";
import {
  saveSharedVar,
  deleteSharedVar,
  makeSharedVarSecret,
  setSharedVarNote,
} from "@/lib/data/shared-vars/authoring";
import {
  listSharedVars,
  type SharedVarDTO,
} from "@/lib/data/shared-vars/team-view";
import { userError } from "../../i18n/user-error";

const SharedVarScopeEnum = builder.enumType("SharedVarScope", {
  values: ["teamWide", "environment", "project"] as const,
});

const SharedVarEnvironmentRef = builder
  .objectRef<SharedVarDTO["environments"][number]>("SharedVarEnvironment")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      name: t.exposeString("name"),
      projectName: t.exposeString("projectName"),
    }),
  });

const SharedVarProjectRef = builder
  .objectRef<SharedVarDTO["projects"][number]>("SharedVarProject")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      name: t.exposeString("name"),
      slug: t.exposeString("slug"),
    }),
  });

const SharedVarAppRef = builder
  .objectRef<SharedVarDTO["apps"][number]>("SharedVarApp")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      name: t.exposeString("name"),
      slug: t.exposeString("slug"),
    }),
  });

const SharedVarRef = builder.objectRef<SharedVarDTO>("SharedVar").implement({
  description:
    "A shared environment variable of the active team (ADR-0010/0012/0051). Secret values " +
    "are masked. Team / environment / project scopes say who it is AVAILABLE to, and it " +
    "injects only through explicit per-app links (opt-in).",
  fields: (t) => ({
    id: t.exposeID("id", { nullable: false }),
    key: t.exposeString("key"),
    value: t.exposeString("value"),
    masked: t.exposeBoolean("masked"),
    type: t.field({ type: EnvVarTypeEnum, resolve: (v) => v.type }),
    note: t.exposeString("note", {
      nullable: true,
      description:
        "What the variable is for. Plain text, readable by anyone who can see the variable.",
    }),
    targets: t.field({
      type: [EnvTargetEnum],
      description: "Deploy runtimes this variable applies to.",
      resolve: (v) => v.targets,
    }),
    teamWide: t.exposeBoolean("teamWide", {
      description: "It is offered to every app of the team.",
    }),
    environmentIds: t.exposeIDList("environmentIds"),
    projectIds: t.exposeIDList("projectIds"),
    appIds: t.exposeIDList("appIds"),
    environments: t.field({
      type: [SharedVarEnvironmentRef],
      resolve: (v) => v.environments,
    }),
    projects: t.field({
      type: [SharedVarProjectRef],
      resolve: (v) => v.projects,
    }),
    apps: t.field({ type: [SharedVarAppRef], resolve: (v) => v.apps }),
    createdBy: t.field({
      type: VarAuthorRef,
      nullable: true,
      resolve: (v) => v.createdBy,
    }),
    updatedBy: t.field({
      type: VarAuthorRef,
      nullable: true,
      resolve: (v) => v.updatedBy,
    }),
    createdAt: t.exposeString("createdAt"),
    updatedAt: t.exposeString("updatedAt"),
  }),
});

const AppSharedVarRef = builder
  .objectRef<AppSharedVarDTO>("AppSharedVar")
  .implement({
    description:
      "A shared variable as seen from one app. `linked` is the explicit opt-in " +
      "(the only thing that injects - ADR-0012); `inScope`/`scope` say whether an " +
      "availability scope suggests it here.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      key: t.exposeString("key"),
      value: t.exposeString("value", {
        description: "Masked for secrets, like SharedVar.value.",
      }),
      masked: t.exposeBoolean("masked"),
      type: t.field({ type: EnvVarTypeEnum, resolve: (v) => v.type }),
      note: t.exposeString("note", {
        nullable: true,
        description:
          "What the variable is for. Plain text, readable by anyone who can see the variable.",
      }),
      targets: t.field({ type: [EnvTargetEnum], resolve: (v) => v.targets }),
      linked: t.exposeBoolean("linked", {
        description: "The app opted in - the var injects on its next deploy.",
      }),
      inScope: t.exposeBoolean("inScope", {
        description:
          "An availability scope (team / environment / project) covers this app.",
      }),
      scope: t.field({
        type: SharedVarScopeEnum,
        nullable: true,
        description:
          "The most specific covering scope: teamWide | environment | project.",
        resolve: (x) => x.scope,
      }),
      updatedBy: t.field({
        type: VarAuthorRef,
        nullable: true,
        resolve: (v) => v.updatedBy,
      }),
      updatedAt: t.exposeString("updatedAt"),
    }),
  });

const SaveSharedVarInputType = builder.inputType("SaveSharedVarInput", {
  description:
    "Create (omit id) or update (provide id) one shared variable. It must be " +
    "shared with something: the team, ≥1 environment, ≥1 project, or ≥1 app.",
  fields: (t) => ({
    id: t.id({ required: false }),
    key: t.string({ required: true }),
    value: t.string({ required: true }),
    type: t.field({ type: EnvVarTypeEnum, required: true }),
    targets: t.field({ type: [EnvTargetEnum], required: false }),
    note: t.string({
      required: false,
      description:
        "At most 1000 characters. Left out keeps the stored note; an empty string removes it.",
    }),
    teamWide: t.boolean({
      required: true,
      description:
        "Offer it to every app of the active team. It is SUGGESTED there; the " +
        "per-app link injects (ADR-0012).",
    }),
    environmentIds: t.idList({ required: true }),
    projectIds: t.idList({ required: true }),
    appIds: t.idList({
      required: false,
      description:
        "The per-app links, as a whole set. OMIT to leave the existing links " +
        "untouched - that is what preserves setSharedVarAppLink's app-side toggle.",
    }),
  }),
});

builder.queryFields((t) => ({
  sharedVars: t.field({
    type: [SharedVarRef],
    authScopes: { capability: "manage_env" },
    description: "All shared variables in the active team, A→Z.",
    resolve: () => listSharedVars(),
  }),
  sharedVarsForApp: t.field({
    type: [AppSharedVarRef],
    authScopes: { capability: "manage_env" },
    description:
      "Every team shared variable as seen from one app, with its opt-in (link) state.",
    args: { appId: t.arg.id({ required: true }) },
    resolve: (_r, { appId }) => listSharedVarsForApp(appId),
  }),
}));

builder.mutationFields((t) => ({
  makeSharedVarSecret: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_env" },
    unauthorizedError: () =>
      "You can’t mark this shared variable as secret with your role in this team. Ask a team admin for the Manage environment variables permission.",
    description:
      "Make a variable Secret without changing its stored value or scope.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await makeSharedVarSecret(id);
      return true;
    },
  }),
  saveSharedVar: t.field({
    type: SharedVarRef,
    authScopes: { capability: "manage_env" },
    unauthorizedError: () =>
      "You can’t save this shared variable with your role in this team. Ask a team admin for the Manage environment variables permission.",
    description:
      "Create or update a shared variable; returns the saved entity.",
    args: { input: t.arg({ type: SaveSharedVarInputType, required: true }) },
    resolve: async (_r, { input }) => {
      const id = await saveSharedVar({
        id: input.id ?? undefined,
        key: input.key,
        value: input.value,
        type: input.type,
        targets: input.targets ?? undefined,
        teamWide: input.teamWide,
        environmentIds: input.environmentIds,
        projectIds: input.projectIds,
        appIds: input.appIds ?? undefined,
        note: input.note === null ? undefined : input.note,
      });
      const saved = (await listSharedVars()).find((v) => v.id === id);
      if (!saved) throw userError("api.sharedVariableNotFound");
      return saved;
    },
  }),
  setSharedVarNote: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_env" },
    unauthorizedError: () =>
      "You can’t change this shared variable’s note with your role in this team. Ask a team admin for the Manage environment variables permission.",
    description:
      "Set or remove (null or empty) a shared variable's note, secrets included. A note is not deployed, so no app has pending changes after it.",
    args: {
      id: t.arg.id({ required: true }),
      note: t.arg.string({ required: false }),
    },
    resolve: async (_r, { id, note }) => {
      await setSharedVarNote(id, note ?? null);
      return true;
    },
  }),
  setSharedVarAppLink: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_env" },
    unauthorizedError: () =>
      "You can’t change which Apps use this shared variable with your role in this team. Ask a team admin for the Manage environment variables permission.",
    description: "Link or unlink a shared variable to one app. Returns true.",
    args: {
      varId: t.arg.id({ required: true }),
      appId: t.arg.id({ required: true }),
      linked: t.arg.boolean({ required: true }),
    },
    resolve: async (_r, { varId, appId, linked }) => {
      await setSharedVarAppLink(varId, appId, linked);
      return true;
    },
  }),
  deleteSharedVar: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_env" },
    unauthorizedError: () =>
      "You can’t delete this shared variable with your role in this team. Ask a team admin for the Manage environment variables permission.",
    description: "Delete a shared variable. Returns true.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await deleteSharedVar(id);
      return true;
    },
  }),
}));
