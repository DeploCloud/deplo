import { builder } from "../builder";
import type { Capability, Role } from "@/lib/types/identity";
import { CapabilityEnum, MemberRankEnum } from "./enums";
import { setMemberAccess, setUserTeamAccess } from "@/lib/data/users/access";
import { type AccessNodeGrant } from "@/lib/data/users/node-grants";
import { type UserTeamAccessDTO } from "@/lib/data/users/access-read";

const AccessTargetKindEnum = builder.enumType("AccessTargetKind", {
  values: ["project", "folder", "app"] as const,
  description: "What a per-target capability set is attached to.",
});

const AccessTargetRef = builder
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

const UserTeamAccessRef = builder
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
      extensionPermissions: t.exposeStringList("extensionPermissions", {
        description:
          "Beta: the function permissions (`ext.<slug>.<function>`) of installed extensions they hold, from their role or their own set.",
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
    projectIds: t.idList({ required: false }),
    folderIds: t.idList({ required: false }),
    appIds: t.idList({ required: false }),
    capabilities: t.field({ type: [CapabilityEnum], required: true }),
  }),
});

const SetMemberAccessInputType = builder.inputType("SetMemberAccessInput", {
  fields: (t) => ({
    userId: t.id({ required: true }),
    teamId: t.id({
      required: false,
      description:
        "Another team than the active one. Only an instance admin may name one.",
    }),
    roleId: t.id({ required: true }),
    granular: t.boolean({ required: true }),
    targets: t.field({ type: [AccessTargetInputType], required: false }),
    capabilities: t.field({ type: [CapabilityEnum], required: false }),
    extensionPermissions: t.stringList({
      required: false,
      description:
        "Beta: the installed extensions' function permissions of their own set. Left out, a new role brings its own and the same role leaves them as they are.",
    }),
  }),
});

builder.mutationFields((t) => ({
  setMemberAccess: t.field({
    type: [UserTeamAccessRef],
    authScopes: { $any: { capability: "manage_members", instanceAdmin: true } },
    unauthorizedError: () =>
      "You can’t change this team member’s access with your role in this team. Ask a team admin for the Manage members permission.",
    description:
      "Set one member's role and per-target access, in the active team or, for an instance admin, the team named by teamId. Whole-set replace: targets not sent are removed.",
    args: { input: t.arg({ type: SetMemberAccessInputType, required: true }) },
    resolve: (_root, { input }) => {
      const access = {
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
        extensionPermissions: input.extensionPermissions ?? undefined,
      };
      return input.teamId
        ? setUserTeamAccess({ ...access, teamId: input.teamId })
        : setMemberAccess(access);
    },
  }),
}));
