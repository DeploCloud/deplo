"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { reorderBlock } from "@/lib/ui/reorder-block";
import { gqlAction } from "@/lib/graphql-client";
import type { GridArrangement } from "./grid-arrangement";
import type { AppsGridProps } from "./grid-contract";

const REORDER_SERVICES = `mutation($ids: [ID!]!) { reorderApps(appIds: $ids) }`;
const REORDER_FOLDERS = `mutation($ids: [ID!]!) { reorderFolders(folderIds: $ids) }`;
const REORDER_PROJECT_CONTAINERS = `mutation($ids: [ID!]!) { reorderProjects(projectIds: $ids) }`;
const MOVE_TO_FOLDER = `mutation($appId: ID!, $folderId: ID) { moveAppToFolder(id: $appId, folderId: $folderId) }`;
const MOVE_SERVICE_TO_PROJECT = `mutation($appId: ID!, $projectId: ID) { moveAppToProject(id: $appId, projectId: $projectId) }`;
const DELETE_FOLDER = `mutation($id: ID!, $deleteApps: Boolean, $deleteEmptyTeam: Boolean) { deleteFolder(id: $id, deleteApps: $deleteApps, deleteEmptyTeam: $deleteEmptyTeam) }`;
const DELETE_PROJECT = `mutation($id: ID!, $deleteApps: Boolean, $deleteEmptyTeam: Boolean) { deleteProject(id: $id, deleteApps: $deleteApps, deleteEmptyTeam: $deleteEmptyTeam) }`;
const MOVE_FOLDER = `mutation($id: ID!, $parentId: ID) { moveFolder(id: $id, parentId: $parentId) }`;
const BULK_MOVE = `mutation($ids: [ID!]!, $folderId: ID) { moveAppsToFolder(appIds: $ids, folderId: $folderId) }`;
const BULK_DELETE = `mutation($ids: [ID!]!, $deleteEmptyTeam: Boolean) { deleteApps(ids: $ids, deleteEmptyTeam: $deleteEmptyTeam) }`;

export function useGridMutations({
  arrangement,
  openFolder,
  clearSelection,
  selectedAppIds,
  selectedFolderIds,
  selectedProjectIds,
  bulkDeleteApps,
  onDeleted,
  onRestored,
}: {
  arrangement: GridArrangement;
  openFolder: AppsGridProps["openFolder"];
  clearSelection: () => void;
  selectedAppIds: string[];
  selectedFolderIds: string[];
  selectedProjectIds: string[];
  bulkDeleteApps: boolean;
  onDeleted: (ids: string[]) => void;
  onRestored: (ids: string[]) => void;
}) {
  const t = useTranslations("overview.moves");
  const router = useRouter();
  const [, startTransition] = React.useTransition();
  const {
    order,
    setOrder,
    folderOrder,
    setFolderOrder,
    projectOrder,
    setProjectOrder,
    setMovedIds,
    folderItems,
    projectItems,
  } = arrangement;

  function bulkMoveTo(folderId: string | null) {
    const ids = selectedAppIds;
    if (ids.length === 0) return;
    startTransition(async () => {
      const res = await gqlAction(BULK_MOVE, { ids, folderId });
      if (res.ok) {
        toast.success(t("apps", { count: ids.length }));
        clearSelection();
        router.refresh();
      } else toast.error(res.error);
    });
  }

  async function moveSelectionInto(folderId: string) {
    const ids = selectedAppIds;
    if (ids.length) {
      const res = await gqlAction(BULK_MOVE, { ids, folderId });
      if (!res.ok) return void toast.error(res.error);
    }
    clearSelection();
  }

  async function moveSelectionIntoProject(projectId: string) {
    const results = await Promise.all(
      selectedAppIds.map((appId) =>
        gqlAction(MOVE_SERVICE_TO_PROJECT, { appId, projectId }),
      ),
    );
    const failed = results.find((r) => !r.ok);
    if (failed) toast.error(failed.error);
    clearSelection();
  }

  async function bulkDelete(deleteEmptyTeam: boolean) {
    const appIds = selectedAppIds;
    const folderIds = selectedFolderIds;
    const projectIds = selectedProjectIds;
    const all = [...appIds, ...folderIds, ...projectIds];
    onDeleted(all);
    const results = await Promise.all([
      ...(appIds.length
        ? [gqlAction(BULK_DELETE, { ids: appIds, deleteEmptyTeam })]
        : []),
      ...folderIds.map((id) =>
        gqlAction(DELETE_FOLDER, {
          id,
          deleteApps: bulkDeleteApps,
          deleteEmptyTeam,
        }),
      ),
      ...projectIds.map((id) =>
        gqlAction(DELETE_PROJECT, {
          id,
          deleteApps: bulkDeleteApps,
          deleteEmptyTeam,
        }),
      ),
    ]);
    router.refresh();
    const failed = results.find((r) => !r.ok);
    if (!failed) clearSelection();
    else onRestored(all);
    return failed ?? { ok: true as const, data: undefined };
  }

  function persistReorder(mutation: string, ids: string[], revert: () => void) {
    startTransition(async () => {
      const res = await gqlAction(mutation, { ids });
      if (res.ok) router.refresh();
      else {
        toast.error(res.error);
        revert();
      }
    });
  }

  function moveApp(appId: string, folderId: string | null) {
    setMovedIds((prev) => new Set(prev).add(appId));
    startTransition(async () => {
      const res = await gqlAction(MOVE_TO_FOLDER, { appId, folderId });
      if (res.ok) {
        toast.success(folderId ? t("toFolder") : t("outOfFolder"));
        router.refresh();
      } else {
        toast.error(res.error);
        setMovedIds((prev) => {
          const next = new Set(prev);
          next.delete(appId);
          return next;
        });
      }
    });
  }

  function moveFoldersOut(ids: string[]) {
    if (ids.length === 0) return;
    const dest = openFolder?.parentId ?? null;
    setMovedIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      return next;
    });
    startTransition(async () => {
      const results = await Promise.all(
        ids.map((id) => gqlAction(MOVE_FOLDER, { id, parentId: dest })),
      );
      const failed = results.find((r) => !r.ok);
      if (!failed) {
        toast.success(
          ids.length === 1
            ? t("outOfFolder")
            : t("foldersOut", { count: ids.length }),
        );
        if (ids.length > 1) clearSelection();
      } else {
        toast.error(failed.error);
        setMovedIds((prev) => {
          const next = new Set(prev);
          ids.forEach((id) => next.delete(id));
          return next;
        });
      }
      router.refresh();
    });
  }

  function moveAppToProject(appId: string, projectId: string | null) {
    setMovedIds((prev) => new Set(prev).add(appId));
    startTransition(async () => {
      const res = await gqlAction(MOVE_SERVICE_TO_PROJECT, {
        appId,
        projectId,
      });
      if (res.ok) {
        toast.success(projectId ? t("intoProject") : t("outOfProject"));
        router.refresh();
      } else {
        toast.error(res.error);
        setMovedIds((prev) => {
          const next = new Set(prev);
          next.delete(appId);
          return next;
        });
      }
    });
  }

  function moveAppsToProject(ids: string[], projectId: string | null) {
    if (ids.length === 0) return;
    setMovedIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      return next;
    });
    startTransition(async () => {
      const results = await Promise.all(
        ids.map((appId) =>
          gqlAction(MOVE_SERVICE_TO_PROJECT, { appId, projectId }),
        ),
      );
      const failed = results.find((r) => !r.ok);
      if (!failed) {
        toast.success(t("apps", { count: ids.length }));
        clearSelection();
      } else {
        toast.error(failed.error);
        // Revert here: an all-failed batch refreshes to identical props, so hidden ids stay hidden.
        setMovedIds((prev) => {
          const next = new Set(prev);
          ids.forEach((id) => next.delete(id));
          return next;
        });
      }
      router.refresh();
    });
  }

  function reorderAppList(activeId: string, overId: string, block: string[]) {
    const next = reorderBlock(order, activeId, overId, block);
    if (!next) return;
    const previous = order;
    setOrder(next);
    persistReorder(REORDER_SERVICES, next, () => setOrder(previous));
  }

  function reorderFolderList(
    activeId: string,
    overId: string,
    block: string[],
  ) {
    const next = reorderBlock(
      folderItems.map((f) => f.id),
      activeId,
      overId,
      block,
    );
    if (!next) return;
    const previous = folderOrder;
    setFolderOrder(next);
    persistReorder(REORDER_FOLDERS, next, () => setFolderOrder(previous));
  }

  function reorderProjectList(
    activeId: string,
    overId: string,
    block: string[],
  ) {
    const next = reorderBlock(
      projectItems.map((p) => p.id),
      activeId,
      overId,
      block,
    );
    if (!next) return;
    const previous = projectOrder;
    setProjectOrder(next);
    persistReorder(REORDER_PROJECT_CONTAINERS, next, () =>
      setProjectOrder(previous),
    );
  }

  return {
    bulkMoveTo,
    moveSelectionInto,
    moveSelectionIntoProject,
    bulkDelete,
    moveApp,
    moveFoldersOut,
    moveAppToProject,
    moveAppsToProject,
    reorderAppList,
    reorderFolderList,
    reorderProjectList,
  };
}
