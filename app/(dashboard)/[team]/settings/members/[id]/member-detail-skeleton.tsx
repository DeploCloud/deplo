"use client";

import * as React from "react";
import { PARTIAL_CAPABILITIES } from "@/components/settings/permission-picker";
import type { TeamRoleDTO } from "@/lib/data/roles/role-list";
import { MemberDetailTabs } from "./member-detail-tabs";

const SKELETON_ROLES: TeamRoleDTO[] = [
  ["Owner", "Full access to the team, members and settings."],
  ["Member", "Deploys and manages apps, no team settings."],
  ["Viewer", "Sees everything, changes nothing."],
].map(([name, description]) => ({
  id: name,
  name,
  description,
  builtinKey: null,
  capabilities: [],
  extensionPermissions: [],
  requireTwoFactor: false,
  memberCount: 0,
  modified: false,
  locked: false,
  scope: null,
  createdAt: "",
}));

/** Another member of the team, opened by an owner: the page's usual shape. */
export function MemberDetailSkeleton({
  activity,
}: {
  activity: React.ReactNode;
}) {
  return (
    <MemberDetailTabs
      loading
      activity={activity}
      member={{
        userId: "",
        membershipId: "",
        username: "username",
        name: "username",
        role: "member",
        roleId: null,
        roleName: "Member",
        roleScoped: false,
        capabilities: [],
        accessDelta: null,
        tokenCount: 0,
        agentCount: 0,
        isPrimaryOwner: false,
        isInstanceAdmin: false,
        avatarColor: "",
        avatarUrl: null,
        createdAt: "",
      }}
      access={{
        teamId: "",
        teamName: "",
        roleId: "none",
        roleName: "Member",
        rank: "member",
        granular: false,
        baseCapabilities: PARTIAL_CAPABILITIES,
        extensionPermissions: [],
        customCapabilities: false,
        nodes: [],
        isFounder: false,
      }}
      roles={SKELETON_ROLES}
      tree={[]}
      canAssignOwner
      isSelf={false}
      canManageAccount
      viewerIsPrimaryOwner={false}
      viewerTwoFactorEnabled={false}
    />
  );
}
