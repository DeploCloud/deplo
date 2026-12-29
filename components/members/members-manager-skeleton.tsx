"use client";

import type { MemberDTO } from "@/lib/data/members/roster";
import { MembersManager } from "./members-manager";

const SKELETON_MEMBER: MemberDTO = {
  userId: "",
  membershipId: "",
  username: "username",
  name: "Full name",
  role: "owner",
  roleId: null,
  roleName: null,
  roleScoped: false,
  capabilities: [],
  accessDelta: null,
  tokenCount: 0,
  agentCount: 0,
  isPrimaryOwner: true,
  isInstanceAdmin: true,
  avatarColor: "",
  avatarUrl: null,
  createdAt: "",
};

/** A team of one, the shape most rosters start as: no search bar, one card. */
export function MembersManagerSkeleton() {
  return (
    <MembersManager
      members={[SKELETON_MEMBER]}
      currentUserId=""
      canManage
      isAdmin
      loading
    />
  );
}
