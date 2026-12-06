import { builder } from "../builder";
import type { Capability, Role } from "@/lib/types/identity";
import { CapabilityEnum, MemberRankEnum } from "./enums";
import {
  addUserToTeam,
  removeUserFromTeam,
  setMemberAccess,
  setUserTeamAccess,
  type AccessNodeGrant,
  type UserTeamAccessDTO,
} from "@/lib/data/user-access";

const AccessTargetKindEnum = builder.enumType("AccessTargetKind", {
  values: ["project", "folder", "app"] as const,
  description: "What a per-target capability set is attached to.",
});

export const AccessTargetRef = builder
  .objectRef<AccessNodeGrant>("AccessTarget")
  .implement({
    description:
      "A capability set attached to one project, folder or app. It REPLACES the team role's set inside it, and may allow more than the role does.",
    fields: (t) => ({
      kind: t.field({ type: AccessTargetKindEnum, resolve: (n) => n.kind }),
      targetId: t.id({ resolve: (n) => n.nodeId }),
      name: t.exposeString("name"),
      capabilities: t.field({
        type: [CapabilityEnum],
        resolve: (n) => n.capabilities,
      }),
    }),
  });

export const UserTeamAccessRef = builder
  .objectRef<UserTeamAccessDTO>("UserTeamAccess")
  .implement({
    description:
      "What one person can do in one team, as an instance admin sets it.",
    fields: (t) => ({
      teamId: t.exposeID("teamId"),
      teamName: t.exposeString("teamName"),
      roleId: t.exposeID("roleId", { nullable: true }),
      roleName: t.exposeString("roleName", { nullable: true }),
      rank: t.field({
        type: MemberRankEnum,
        description: "Only `owner` outranks.",
        resolve: (a) => a.rank as Role,
      }),
      granular: t.exposeBoolean("granular", {
        description:
          "Their reach IS the targets below: they touch those and nothing else, whatever their role reaches. Stored as the admin's choice, so deleting the last target doesn't silently turn it off.",
      }),
      baseCapabilities: t.field({
        type: [CapabilityEnum],
        description:
          "The set on the membership - their own when they hold one, else their role's.",
        resolve: (a) => a.baseCapabilities,
      }),
      customCapabilities: t.exposeBoolean("customCapabilities", {
        description:
          "That set is theirs, so saving their role no longer rewrites it.",
      }),
      targets: t.field({ type: [AccessTargetRef], resolve: (a) => a.nodes }),
      isFounder: t.exposeBoolean("isFounder", {
        description:
          "The team's primary owner. Their access can't be changed by anyone, instance admins included.",
      }),
    }),
  });

const AccessTargetInputType = builder.inputType("AccessTargetInput", {
  description:
    "One capability set, applied to every target named here. Send several to give different targets different sets.",
  fields: (t) => ({
    projectIds: t.stringList({ required: false }),
    folderIds: t.stringList({ required: false }),
    appIds: t.stringList({ required: false }),
    capabilities: t.field({ type: [CapabilityEnum], required: true }),
  }),
});

const SetUserTeamAccessInputType = builder.inputType("SetUserTeamAccessInput", {
  fields: (t) => ({
    userId: t.string({ required: true }),
    teamId: t.string({ required: true }),
    roleId: t.string({ required: true }),
    granular: t.boolean({ required: true }),
    targets: t.field({ type: [AccessTargetInputType], required: false }),
  }),
});

const SetMemberAccessInputType = builder.inputType("SetMemberAccessInput", {
  description:
    "Deliberately carries no teamId: the active team is the caller's, and an id here would be a way to write another team's memberships.",
  fields: (t) => ({
    userId: t.string({ required: true }),
    roleId: t.string({ required: true }),
    granular: t.boolean({ required: true }),
    targets: t.field({ type: [AccessTargetInputType], required: false }),
    capabilities: t.field({ type: [CapabilityEnum], required: false }),
  }),
});

const UserTeamInputType = builder.inputType("UserTeamInput", {
  fields: (t) => ({
    userId: t.string({ required: true }),
    teamId: t.string({ required: true }),
    roleId: t.string({ required: false }),
  }),
});

builder.mutationFields((t) => ({
  setUserTeamAccess: t.field({
    type: [UserTeamAccessRef],
    authScopes: { instanceAdmin: true },
    description:
      "Set one person's role and per-target access in one team. Whole-set replace: targets not sent are removed.",
    args: {
      input: t.arg({ type: SetUserTeamAccessInputType, required: true }),
    },
    resolve: (_root, { input }) =>
      setUserTeamAccess({
        userId: input.userId,
        teamId: input.teamId,
        roleId: input.roleId,
        granular: input.granular,
        grants: input.targets?.map((g) => ({
          projectIds: g.projectIds ?? undefined,
          folderIds: g.folderIds ?? undefined,
          appIds: g.appIds ?? undefined,
          capabilities: g.capabilities as never,
        })),
      }),
  }),
  setMemberAccess: t.field({
    type: [UserTeamAccessRef],
    authScopes: { capability: "manage_members" },
    unauthorizedError: () =>
      "You can’t change this team member’s access with your current team role. Ask a team admin for the Manage members capability.",
    description:
      "Set one member's role and per-target access in the ACTIVE team. The team is the caller's own - there is no id to pass, which is what keeps it from reaching another one.",
    args: { input: t.arg({ type: SetMemberAccessInputType, required: true }) },
    resolve: (_root, { input }) =>
      setMemberAccess({
        userId: input.userId,
        roleId: input.roleId,
        granular: input.granular,
        grants: input.targets?.map((g) => ({
          projectIds: g.projectIds ?? undefined,
          folderIds: g.folderIds ?? undefined,
          appIds: g.appIds ?? undefined,
          capabilities: g.capabilities as never,
        })),
        capabilities: (input.capabilities as Capability[] | null) ?? undefined,
      }),
  }),
  addUserToTeam: t.field({
    type: [UserTeamAccessRef],
    authScopes: { instanceAdmin: true },
    description: "Put this person in a team with a role.",
    args: { input: t.arg({ type: UserTeamInputType, required: true }) },
    resolve: (_root, { input }) => {
      if (!input.roleId) throw new Error("Choose a role for this member");
      return addUserToTeam({
        userId: input.userId,
        teamId: input.teamId,
        roleId: input.roleId,
      });
    },
  }),
  removeUserFromTeam: t.field({
    type: [UserTeamAccessRef],
    authScopes: { instanceAdmin: true },
    description:
      "Take this person out of a team. Per-target access belongs to a team, so this is the one action that removes all of it at once.",
    args: { input: t.arg({ type: UserTeamInputType, required: true }) },
    resolve: (_root, { input }) =>
      removeUserFromTeam({ userId: input.userId, teamId: input.teamId }),
  }),
}));
