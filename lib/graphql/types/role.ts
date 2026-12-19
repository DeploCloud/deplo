import { builder } from "../builder";
import { CapabilityEnum } from "./enums";
import { resetRole } from "@/lib/data/roles/builtin-roles";
import {
  createRole,
  updateRole,
  deleteRole,
} from "@/lib/data/roles/role-editing";
import { listRoles, type TeamRoleDTO } from "@/lib/data/roles/role-list";

const DefaultRoleEnum = builder.enumType("DefaultRole", {
  values: ["owner", "member", "viewer"] as const,
});

const RoleScopeRef = builder
  .objectRef<{
    projectIds: string[];
    environmentIds: string[];
    folderIds: string[];
    appIds: string[];
  }>("RoleScope")
  .implement({
    description:
      "The projects, folders and apps a role reaches. A folder brings its whole subtree. All three empty means it reaches nothing, which is what a scope whose nodes were all deleted becomes.",
    fields: (t) => ({
      projectIds: t.exposeIDList("projectIds"),
      environmentIds: t.exposeIDList("environmentIds"),
      folderIds: t.exposeIDList("folderIds"),
      appIds: t.exposeIDList("appIds"),
    }),
  });

export const TeamRoleRef = builder
  .objectRef<TeamRoleDTO>("TeamRole")
  .implement({
    description:
      "A named capability set members of the active team can be assigned. Three defaults (owner/member/viewer) plus any number the team authors itself.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      name: t.exposeString("name"),
      description: t.exposeString("description", { nullable: true }),
      builtinKey: t.field({
        type: DefaultRoleEnum,
        nullable: true,
        description:
          "Set for one of the three default roles; null for a role the team created.",
        resolve: (r) => r.builtinKey,
      }),
      capabilities: t.field({
        type: [CapabilityEnum],
        description:
          "Exactly what a member holding this role can do. `view` is always included.",
        resolve: (r) => r.capabilities,
      }),
      extensionPermissions: t.exposeStringList("extensionPermissions", {
        description:
          "Experimental: the function permissions (`ext.<slug>.<function>`) of installed extensions this role holds, apart from `capabilities`.",
      }),
      requireTwoFactor: t.exposeBoolean("requireTwoFactor", {
        description:
          "Holders of this role must have two-factor authentication; without it they resolve no capabilities at all, over the UI and the API alike.",
      }),
      memberCount: t.exposeInt("memberCount"),
      modified: t.exposeBoolean("modified", {
        description:
          "A default role edited away from what Deplo ships - it can be reset.",
      }),
      locked: t.exposeBoolean("locked", {
        description:
          "The Owner default: always full access, not editable, so a team can never edit its way out of administering itself.",
      }),
      scope: t.field({
        type: RoleScopeRef,
        nullable: true,
        description:
          "Where in the team this role reaches. Null means the whole of it, which is every role until one is limited. A scoped role also loses every capability that only means something team-wide.",
        resolve: (r) => r.scope,
      }),
      createdAt: t.exposeString("createdAt"),
    }),
  });

const RoleScopeInputType = builder.inputType("RoleScopeInput", {
  description:
    "The nodes a role reaches. Ticking a project, one of its environments or a folder covers everything inside it, now and later; omit the field entirely for the whole team.",
  fields: (t) => ({
    projectIds: t.idList({ required: false }),
    environmentIds: t.idList({ required: false }),
    folderIds: t.idList({ required: false }),
    appIds: t.idList({ required: false }),
  }),
});

const CreateRoleInputType = builder.inputType("CreateRoleInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    description: t.string({ required: false }),
    capabilities: t.field({ type: [CapabilityEnum], required: false }),
    extensionPermissions: t.stringList({
      required: false,
      description:
        "Experimental: the installed extensions' function permissions the role holds. Omit to leave them as they are.",
    }),
    requireTwoFactor: t.boolean({ required: false }),
    scope: t.field({ type: RoleScopeInputType, required: false }),
  }),
});

const UpdateRoleInputType = builder.inputType("UpdateRoleInput", {
  fields: (t) => ({
    id: t.id({ required: true }),
    name: t.string({ required: true }),
    description: t.string({ required: false }),
    capabilities: t.field({ type: [CapabilityEnum], required: false }),
    extensionPermissions: t.stringList({
      required: false,
      description:
        "Experimental: the installed extensions' function permissions the role holds. Omit to leave them as they are.",
    }),
    requireTwoFactor: t.boolean({ required: false }),
    scope: t.field({ type: RoleScopeInputType, required: false }),
    clearScope: t.boolean({ required: false }),
  }),
});

builder.queryFields((t) => ({
  teamRoles: t.field({
    type: [TeamRoleRef],
    authScopes: { loggedIn: true },
    description:
      "Every role of the active team - defaults first, then the team's own.",
    resolve: () => listRoles(),
  }),
}));

builder.mutationFields((t) => ({
  createRole: t.field({
    type: TeamRoleRef,
    authScopes: { capability: "manage_roles" },
    description: "Create a custom role for the active team.",
    args: { input: t.arg({ type: CreateRoleInputType, required: true }) },
    resolve: (_r, { input }) =>
      createRole({
        name: input.name,
        description: input.description ?? null,
        capabilities: (input.capabilities ?? undefined) as never,
        extensionPermissions: input.extensionPermissions ?? undefined,
        requireTwoFactor: input.requireTwoFactor ?? false,
        scope: input.scope
          ? {
              projectIds: input.scope.projectIds ?? undefined,
              environmentIds: input.scope.environmentIds ?? undefined,
              folderIds: input.scope.folderIds ?? undefined,
              appIds: input.scope.appIds ?? undefined,
            }
          : null,
      }),
  }),
  updateRole: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_roles" },
    description:
      "Rename and/or re-scope a role. Every member holding it gets the new capability set immediately. Returns true.",
    args: { input: t.arg({ type: UpdateRoleInputType, required: true }) },
    resolve: async (_r, { input }) => {
      await updateRole({
        id: input.id,
        name: input.name,
        description: input.description ?? null,
        capabilities: (input.capabilities ?? undefined) as never,
        extensionPermissions: input.extensionPermissions ?? undefined,
        requireTwoFactor: input.requireTwoFactor ?? false,
        // Absent must never mean "widen", or a client predating this field unlimits a role it renames.
        scope: input.clearScope
          ? null
          : input.scope
            ? {
                projectIds: input.scope.projectIds ?? undefined,
                environmentIds: input.scope.environmentIds ?? undefined,
                folderIds: input.scope.folderIds ?? undefined,
                appIds: input.scope.appIds ?? undefined,
              }
            : undefined,
      });
      return true;
    },
  }),
  resetRole: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_roles" },
    description:
      "Restore a default role to exactly what Deplo ships, for its members too. Returns true.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await resetRole(id);
      return true;
    },
  }),
  deleteRole: t.field({
    type: "Boolean",
    authScopes: { capability: "manage_roles" },
    description:
      "Delete a custom role. Refuses while any member still holds it. Returns true.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await deleteRole(id);
      return true;
    },
  }),
}));
