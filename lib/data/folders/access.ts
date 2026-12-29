import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  folderGrants as folderGrantsTable,
  memberships as membershipsTable,
} from "../../db/schema/control-plane/access-control";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import { folders as foldersTable } from "../../db/schema/control-plane/projects";
import { actorName, assertUser, getCurrentUser } from "../../auth/current-user";
import {
  aloneCapabilities,
  getActiveTeamId,
  isInstanceAdmin,
  membershipFor,
  ungatedMembership,
  permissionName,
} from "../../membership";
import {
  NODE_GRANTABLE_CAPABILITIES,
  boundedBy,
} from "../../membership-shared";
import { holdsManageTeam } from "../node-access/grant-index";
import { nodeCapabilities } from "../node-access";
import { withView } from "../node-access/resolve";
import { memberScopeFor } from "../node-access/scope";
import { avatarUrlFor } from "../../avatar";
import type { Capability } from "../../types/identity";
import {
  currentIdentity,
  inAppScope,
  inFolderScope,
} from "../../auth/request-context";
import { userError } from "../../i18n/user-error";

export interface FolderGrant {
  folderId: string;
  userId: string;
  username: string;
  name: string;
  avatarColor: string;
  avatarUrl: string | null;
  capabilities: Capability[];
  isOwner: boolean;
}

export { boundedBy };

export { withView };

async function folderRow(
  folderId: string,
): Promise<{ teamId: string; ownerUserId: string | null } | null> {
  const activeTeamId = await getActiveTeamId();
  if (!activeTeamId) return null;
  const rows = await getDb()
    .select({
      teamId: foldersTable.teamId,
      ownerUserId: foldersTable.ownerUserId,
    })
    .from(foldersTable)
    .where(
      and(eq(foldersTable.id, folderId), eq(foldersTable.teamId, activeTeamId)),
    )
    .limit(1);
  const f = rows[0];
  return f ? { teamId: f.teamId, ownerUserId: f.ownerUserId ?? null } : null;
}

async function teamCapsFor(
  userId: string,
  teamId: string,
): Promise<Capability[]> {
  const m = await membershipFor(userId, teamId);
  return m?.capabilities ?? [];
}

async function isFolderSuperUser(
  userId: string,
  teamId: string,
  admin: boolean,
): Promise<boolean> {
  if (admin) return true;
  return (await teamCapsFor(userId, teamId)).includes("manage_team");
}

export async function folderCapabilities(
  folderId: string,
): Promise<Capability[]> {
  return nodeCapabilities({ kind: "folder", id: folderId });
}

export async function requireFolderCapability(
  folderId: string,
  cap: Capability,
): Promise<{ teamId: string; userName: string }> {
  const caps = await folderCapabilities(folderId);
  if (caps.length === 0) throw userError("folders.notFound");
  if (!caps.includes(cap)) {
    throw userError("folders.access.manageDenied");
  }
  const f = await folderRow(folderId);
  const userName = await actorName();
  return { teamId: f!.teamId, userName };
}

export async function canSeeFolder(folderId: string): Promise<boolean> {
  return (await folderCapabilities(folderId)).length > 0;
}

export async function requireFolderCapabilityForApp(
  appId: string,
  cap: Capability,
): Promise<void> {
  const placement = await appPlacement(appId);
  if (!placement) return;
  if (!inAppScope({ id: appId, ...placement }))
    throw userError("apps.notFound");
  const caps = await nodeCapabilities({ kind: "app", id: appId });
  if (caps.length === 0) throw userError("apps.notFound");
  if (!caps.includes(cap)) {
    throw userError("folders.access.permissionInFolder", {
      permission: permissionName(cap),
    });
  }
}

async function appPlacement(
  appId: string,
): Promise<{ folderId: string | null; projectId: string | null } | null> {
  const rows = await getDb()
    .select({ folderId: appsTable.folderId, projectId: appsTable.projectId })
    .from(appsTable)
    .where(eq(appsTable.id, appId))
    .limit(1);
  return rows[0] ?? null;
}

export async function folderIsOwnerOrAdmin(folderId: string): Promise<boolean> {
  const user = await getCurrentUser();
  if (!user) return false;
  const f = await folderRow(folderId);
  if (!f) return false;
  if (await isFolderSuperUser(user.id, f.teamId, await isInstanceAdmin()))
    return true;
  return f.ownerUserId === user.id;
}

export async function visibleFolderIds(
  teamId: string,
): Promise<Set<string> | "all"> {
  // Alone the extension reaches its whole team, with no person's shares.
  if (aloneCapabilities(teamId)?.length) return "all";
  const user = await getCurrentUser();
  if (!user) return new Set();
  const admin = await isInstanceAdmin();
  const scope = admin ? null : await memberScopeFor(user.id, teamId);
  if (!scope && (admin || (await holdsManageTeam(user.id, teamId))))
    return "all";
  if (!admin && (await teamCapsFor(user.id, teamId)).length === 0)
    return new Set();

  const visible = new Set<string>();
  for (const id of scope?.folderIds ?? []) visible.add(id);
  const owned = await getDb()
    .select({ id: foldersTable.id })
    .from(foldersTable)
    .where(
      and(
        eq(foldersTable.teamId, teamId),
        eq(foldersTable.ownerUserId, user.id),
      ),
    );
  for (const r of owned) visible.add(r.id);
  const granted = await getDb()
    .select({ folderId: folderGrantsTable.folderId })
    .from(folderGrantsTable)
    .innerJoin(foldersTable, eq(foldersTable.id, folderGrantsTable.folderId))
    .where(
      and(
        eq(folderGrantsTable.userId, user.id),
        eq(foldersTable.teamId, teamId),
      ),
    );
  for (const r of granted) visible.add(r.folderId);
  if (visible.size === 0) return visible;

  const links = await getDb()
    .select({ id: foldersTable.id, parentId: foldersTable.parentId })
    .from(foldersTable)
    .where(eq(foldersTable.teamId, teamId));
  // Fixpoint walk bounded by the folder count, so a cycle in parent_id cannot spin it.
  for (let pass = 0; pass < links.length; pass++) {
    let grew = false;
    for (const f of links) {
      if (f.parentId && visible.has(f.parentId) && !visible.has(f.id)) {
        visible.add(f.id);
        grew = true;
      }
    }
    if (!grew) break;
  }
  return visible;
}

// A grantee, even one holding every folder capability, may never re-share.
async function requireFolderOwnerOrAdmin(
  folderId: string,
  write = false,
): Promise<{
  teamId: string;
  ownerUserId: string | null;
  actingUserId: string;
}> {
  const user = await assertUser();
  const f = await folderRow(folderId);
  if (!f) throw userError("folders.notFound");
  // A token or an extension stands in for its person only inside its own scope, and shares only with organize_folders.
  const id = currentIdentity();
  if (id?.token || id?.extension) {
    if (!inFolderScope(folderId)) throw userError("folders.notFound");
    if (write) await requireFolderCapability(folderId, "organize_folders");
  }
  const admin = await isInstanceAdmin();
  const isOwner =
    f.ownerUserId === user.id &&
    (admin || (await teamCapsFor(user.id, f.teamId)).length > 0);
  if (!isOwner && !(await isFolderSuperUser(user.id, f.teamId, admin))) {
    if (!(await canSeeFolder(folderId))) throw userError("folders.notFound");
    throw userError("folders.access.ownerOnly");
  }
  return {
    teamId: f.teamId,
    ownerUserId: f.ownerUserId ?? null,
    actingUserId: user.id,
  };
}

async function userIdentity(userId: string): Promise<{
  username: string;
  name: string;
  avatarColor: string;
  avatarUrl: string | null;
} | null> {
  const rows = await getDb()
    .select({
      username: usersTable.username,
      name: usersTable.name,
      avatarColor: usersTable.avatarColor,
      image: usersTable.image,
      email: usersTable.email,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  const r = rows[0];
  if (!r) return null;
  return {
    username: r.username,
    name: r.name,
    avatarColor: r.avatarColor,
    avatarUrl: avatarUrlFor(r),
  };
}

export async function listFolderGrants(
  folderId: string,
): Promise<FolderGrant[]> {
  const { teamId, ownerUserId } = await requireFolderOwnerOrAdmin(folderId);
  const out: FolderGrant[] = [];

  if (ownerUserId) {
    const id = await userIdentity(ownerUserId);
    if (id) {
      out.push({
        folderId,
        userId: ownerUserId,
        username: id.username,
        name: id.name,
        avatarColor: id.avatarColor,
        avatarUrl: id.avatarUrl,
        capabilities: withView(
          (await ungatedMembership(ownerUserId, teamId))?.capabilities ?? [],
        ),
        isOwner: true,
      });
    }
  }

  const rows = await getDb()
    .select({
      userId: folderGrantsTable.userId,
      capability: folderGrantsTable.capability,
    })
    .from(folderGrantsTable)
    .where(eq(folderGrantsTable.folderId, folderId));
  const rawByUser = new Map<string, Capability[]>();
  for (const r of rows) {
    const list = rawByUser.get(r.userId) ?? [];
    list.push(r.capability as Capability);
    rawByUser.set(r.userId, list);
  }
  for (const [userId, raw] of rawByUser) {
    if (userId === ownerUserId) continue;
    const id = await userIdentity(userId);
    if (!id) continue;
    out.push({
      folderId,
      userId,
      username: id.username,
      name: id.name,
      avatarColor: id.avatarColor,
      avatarUrl: id.avatarUrl,
      capabilities: withView(raw),
      isOwner: false,
    });
  }
  return out;
}

export async function grantableFolderCapabilities(
  folderId: string,
): Promise<Capability[]> {
  await requireFolderOwnerOrAdmin(folderId);
  return folderCapabilities(folderId);
}

export async function setFolderGrant(
  folderId: string,
  userId: string,
  caps: Capability[],
): Promise<FolderGrant[]> {
  const { teamId, ownerUserId } = await requireFolderOwnerOrAdmin(
    folderId,
    true,
  );
  if (userId === ownerUserId) throw userError("folders.access.ownerHasAll");

  if (!(await ungatedMembership(userId, teamId))?.capabilities.length)
    throw userError("folders.access.notMember");

  const granterCaps = await folderCapabilities(folderId);
  const bounded = withView(
    boundedBy(boundedBy(caps, granterCaps), NODE_GRANTABLE_CAPABILITIES),
  );

  await getDb().transaction(async (tx) => {
    await tx
      .delete(folderGrantsTable)
      .where(
        and(
          eq(folderGrantsTable.folderId, folderId),
          eq(folderGrantsTable.userId, userId),
        ),
      );
    // With `view` too: it is the only row of a share that gives viewing alone.
    await tx
      .insert(folderGrantsTable)
      .values(bounded.map((c) => ({ folderId, userId, capability: c })));
  });

  return listFolderGrants(folderId);
}

export async function removeFolderGrant(
  folderId: string,
  userId: string,
): Promise<FolderGrant[]> {
  const { ownerUserId } = await requireFolderOwnerOrAdmin(folderId, true);
  if (userId !== ownerUserId) {
    await getDb()
      .delete(folderGrantsTable)
      .where(
        and(
          eq(folderGrantsTable.folderId, folderId),
          eq(folderGrantsTable.userId, userId),
        ),
      );
  }
  return listFolderGrants(folderId);
}

export async function folderShareCandidates(
  folderId: string,
  query?: string,
): Promise<
  {
    userId: string;
    username: string;
    name: string;
    avatarColor: string;
    avatarUrl: string | null;
  }[]
> {
  const { teamId, ownerUserId } = await requireFolderOwnerOrAdmin(folderId);
  const rows = await getDb()
    .select({
      userId: usersTable.id,
      username: usersTable.username,
      name: usersTable.name,
      avatarColor: usersTable.avatarColor,
      image: usersTable.image,
      email: usersTable.email,
    })
    .from(membershipsTable)
    .innerJoin(usersTable, eq(usersTable.id, membershipsTable.userId))
    .where(eq(membershipsTable.teamId, teamId));

  const alreadyGranted = new Set(
    (
      await getDb()
        .select({ userId: folderGrantsTable.userId })
        .from(folderGrantsTable)
        .where(eq(folderGrantsTable.folderId, folderId))
    ).map((r) => r.userId),
  );

  const q = query?.trim().toLowerCase();
  return rows
    .filter((r) => r.userId !== ownerUserId && !alreadyGranted.has(r.userId))
    .filter(
      (r) =>
        !q ||
        r.username.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q),
    )
    .sort((a, b) => a.username.localeCompare(b.username))
    .map((r) => ({
      userId: r.userId,
      username: r.username,
      name: r.name,
      avatarColor: r.avatarColor,
      avatarUrl: avatarUrlFor(r),
    }));
}
