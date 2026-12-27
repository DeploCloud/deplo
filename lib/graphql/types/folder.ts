import { builder } from "../builder";
import { DELETE_EMPTY_TEAM } from "./delete-empty-team";
import {
  listFolders,
  createFolder,
  renameFolder,
  setFolderColor,
  deleteFolder,
  moveFolder,
  moveAppToFolder,
  moveAppsToFolder,
  reorderFolders,
  type FolderSummary,
} from "@/lib/data/folders";
import {
  folderCapabilities,
  folderIsOwnerOrAdmin,
  listFolderGrants,
  grantableFolderCapabilities,
  folderShareCandidates,
  setFolderGrant,
  removeFolderGrant,
  type FolderGrant,
} from "@/lib/data/folder-access";
import type { Capability } from "@/lib/types/identity";
import { CapabilityEnum } from "./enums";

export const FolderRef = builder.objectRef<FolderSummary>("Folder").implement({
  description:
    "A team-wide grouping of apps on the Overview. Apps reference their " +
    "folder via `App.folderId`; folders nest via `parentId` (a tree).",
  fields: (t) => ({
    id: t.exposeID("id", { nullable: false }),
    teamId: t.exposeID("teamId"),
    name: t.exposeString("name"),
    parentId: t.exposeID("parentId", { nullable: true }),
    color: t.exposeString("color", { nullable: true }),
    ownerUserId: t.exposeID("ownerUserId", { nullable: true }),
    appCount: t.exposeInt("appCount"),
    subfolderCount: t.exposeInt("subfolderCount"),
    createdAt: t.exposeString("createdAt"),
    updatedAt: t.exposeString("updatedAt"),
    capabilities: t.field({
      type: ["String"],
      description:
        "The current caller's effective capabilities on this folder (bounded by their team caps).",
      resolve: (f) => folderCapabilities(f.id),
    }),
    isOwner: t.field({
      type: "Boolean",
      description:
        "Whether the caller owns this folder or is a folder super-user (manage_team / admin).",
      resolve: (f) => folderIsOwnerOrAdmin(f.id),
    }),
  }),
});

const FolderAccessRef = builder
  .objectRef<FolderGrant>("FolderAccess")
  .implement({
    description:
      "A user's access to a folder: the owner (isOwner=true, implicit) or a " +
      "member the owner has shared it with, plus their effective capabilities.",
    fields: (t) => ({
      folderId: t.exposeID("folderId"),
      userId: t.exposeID("userId"),
      username: t.exposeString("username"),
      name: t.exposeString("name"),
      avatarColor: t.exposeString("avatarColor"),
      avatarUrl: t.exposeString("avatarUrl", { nullable: true }),
      capabilities: t.exposeStringList("capabilities"),
      isOwner: t.exposeBoolean("isOwner"),
    }),
  });

const FolderShareCandidateRef = builder
  .objectRef<{
    userId: string;
    username: string;
    name: string;
    avatarColor: string;
    avatarUrl: string | null;
  }>("FolderShareCandidate")
  .implement({
    description:
      "A team member the folder could be shared with (used to populate the Share dialog's picker).",
    fields: (t) => ({
      userId: t.exposeID("userId"),
      username: t.exposeString("username"),
      name: t.exposeString("name"),
      avatarColor: t.exposeString("avatarColor"),
      avatarUrl: t.exposeString("avatarUrl", { nullable: true }),
    }),
  });

builder.queryFields((t) => ({
  folders: t.field({
    type: [FolderRef],
    authScopes: { loggedIn: true },
    description: "All folders in the active team, in display order.",
    resolve: () => listFolders(),
  }),
  folderAccess: t.field({
    type: [FolderAccessRef],
    authScopes: { loggedIn: true },
    description:
      "Who can access a folder - its owner plus every user it's shared with. Owner/admin only.",
    args: { folderId: t.arg.id({ required: true }) },
    resolve: (_r, { folderId }) => listFolderGrants(String(folderId)),
  }),
  shareableFolderCapabilities: t.field({
    type: ["String"],
    authScopes: { loggedIn: true },
    description:
      "The capabilities the caller may hand out on a folder (their own effective folder caps). Owner/admin only.",
    args: { folderId: t.arg.id({ required: true }) },
    resolve: (_r, { folderId }) =>
      grantableFolderCapabilities(String(folderId)),
  }),
  folderShareCandidates: t.field({
    type: [FolderShareCandidateRef],
    authScopes: { loggedIn: true },
    description:
      "Team members the folder could be shared with (not the owner, not already sharing it). Owner/admin only.",
    args: {
      folderId: t.arg.id({ required: true }),
      query: t.arg.string({ required: false }),
    },
    resolve: (_r, { folderId, query }) =>
      folderShareCandidates(String(folderId), query ?? undefined),
  }),
}));

const folderScopes = {
  $any: { instanceAdmin: true, capability: "manage_team" },
} as const;

// Sharing is the folder owner's, a team owner's or an instance admin's: no capability says it.
const folderOwner = { loggedIn: true } as const;

builder.mutationFields((t) => ({
  createFolder: t.field({
    type: FolderRef,
    authScopes: { capability: "create_folders" },
    description:
      "Create a folder in the active team; nest it by passing a parent folder id. Requires the create_folders capability; the creator becomes the folder's owner.",
    args: {
      name: t.arg.string({ required: true }),
      color: t.arg.string({ required: false }),
      parentId: t.arg.id({ required: false }),
    },
    resolve: (_r, { name, color, parentId }) =>
      createFolder(
        name,
        color ?? null,
        parentId != null ? String(parentId) : null,
      ),
  }),
  renameFolder: t.field({
    type: "Boolean",
    authScopes: { capability: "organize_folders" },
    unauthorizedError: () =>
      "You can’t rename folders with your role in this team. Ask a team admin for the Organize folders permission.",
    description: "Rename a folder.",
    args: {
      id: t.arg.id({ required: true }),
      name: t.arg.string({ required: true }),
    },
    resolve: async (_r, { id, name }) => {
      await renameFolder(String(id), name);
      return true;
    },
  }),
  setFolderColor: t.field({
    type: "Boolean",
    authScopes: { capability: "organize_folders" },
    unauthorizedError: () =>
      "You can’t change a folder's color with your role in this team. Ask a team admin for the Organize folders permission.",
    description:
      "Set a folder's accent colour (hex, e.g. #3b82f6), or clear it back to the default when color is omitted/null.",
    args: {
      id: t.arg.id({ required: true }),
      color: t.arg.string({ required: false }),
    },
    resolve: async (_r, { id, color }) => {
      await setFolderColor(String(id), color ?? null);
      return true;
    },
  }),
  deleteFolder: t.field({
    type: "Boolean",
    authScopes: { capability: "delete_folders" },
    unauthorizedError: () =>
      "You can’t delete folders with your role in this team. Ask a team admin for the Delete folders permission.",
    description:
      "Delete a folder; its apps fall back to the top level, or are stopped and deleted with it when deleteApps is true (which needs delete_apps on every one of them).",
    args: {
      id: t.arg.id({ required: true }),
      deleteApps: t.arg.boolean({ required: false }),
      deleteEmptyTeam: t.arg.boolean({
        required: false,
        description: DELETE_EMPTY_TEAM,
      }),
    },
    resolve: async (_r, { id, deleteApps, deleteEmptyTeam }) => {
      await deleteFolder(String(id), {
        deleteApps: deleteApps ?? false,
        deleteEmptyTeam: deleteEmptyTeam ?? false,
      });
      return true;
    },
  }),
  moveAppToFolder: t.field({
    type: "Boolean",
    authScopes: { capability: "move_apps" },
    unauthorizedError: () =>
      "You can’t move apps with your role in this team. Ask a team admin for the Move & reorder apps permission.",
    description:
      "Move an app into a folder, or back to the top level when folderId is omitted/null.",
    args: {
      id: t.arg.id({ required: true }),
      folderId: t.arg.id({ required: false }),
    },
    resolve: async (_r, { id: appId, folderId }) => {
      await moveAppToFolder(
        String(appId),
        folderId != null ? String(folderId) : null,
      );
      return true;
    },
  }),
  moveFolder: t.field({
    type: "Boolean",
    authScopes: { capability: "organize_folders" },
    unauthorizedError: () =>
      "You can’t move folders with your role in this team. Ask a team admin for the Organize folders permission.",
    description:
      "Move a folder under a new parent folder, or to the top level when parentId is omitted/null. Rejects moving a folder into itself or a descendant.",
    args: {
      id: t.arg.id({ required: true }),
      parentId: t.arg.id({ required: false }),
    },
    resolve: async (_r, { id, parentId }) => {
      await moveFolder(String(id), parentId != null ? String(parentId) : null);
      return true;
    },
  }),
  moveAppsToFolder: t.field({
    type: "Int",
    authScopes: { capability: "move_apps" },
    unauthorizedError: () =>
      "You can’t move apps with your role in this team. Ask a team admin for the Move & reorder apps permission.",
    description:
      "Bulk-move several apps into a folder (or to the top level when folderId is omitted/null) in one write. Returns how many moved.",
    args: {
      appIds: t.arg.idList({ required: true }),
      folderId: t.arg.id({ required: false }),
    },
    resolve: async (_r, { appIds, folderId }) =>
      moveAppsToFolder(
        appIds.map(String),
        folderId != null ? String(folderId) : null,
      ),
  }),
  reorderFolders: t.field({
    type: "Boolean",
    authScopes: folderScopes,
    description: "Set the team-wide display order of folders in Overview.",
    args: { folderIds: t.arg.idList({ required: true }) },
    resolve: async (_r, { folderIds }) => {
      await reorderFolders(folderIds.map(String));
      return true;
    },
  }),
  setFolderAccess: t.field({
    type: [FolderAccessRef],
    authScopes: folderOwner,
    description:
      "Share a folder with a member, or replace their capabilities on it. Bounded by both your own and their caps; owner/admin only. An empty list leaves viewing alone; `removeFolderAccess` ends the share. Returns the fresh access list.",
    args: {
      folderId: t.arg.id({ required: true }),
      userId: t.arg.id({ required: true }),
      capabilities: t.arg({ type: [CapabilityEnum], required: true }),
    },
    resolve: (_r, { folderId, userId, capabilities }) =>
      setFolderGrant(
        String(folderId),
        String(userId),
        capabilities as Capability[],
      ),
  }),
  removeFolderAccess: t.field({
    type: [FolderAccessRef],
    authScopes: folderOwner,
    description:
      "Revoke a user's access to a folder. Owner/admin only. Returns the fresh access list.",
    args: {
      folderId: t.arg.id({ required: true }),
      userId: t.arg.id({ required: true }),
    },
    resolve: (_r, { folderId, userId }) =>
      removeFolderGrant(String(folderId), String(userId)),
  }),
}));
