import type { ReactNode } from "react";
import type { FolderCardData } from "../folder-card";
import type { ProjectCardData } from "../project-container-card";
import type { AppSummary } from "@/lib/data/apps/summary";
import type { OverviewAppStateView } from "./overview-state";

export type FolderRef = { id: string; name: string; color?: string | null };
export type ProjectRef = FolderRef;

export type TrailSeg = { id: string; name: string; href?: string };

export interface AppsGridProps {
  services: AppSummary[];
  allAppIds: string[];
  folders: FolderCardData[];
  projects: ProjectCardData[];
  allFolders: FolderRef[];
  allProjects: ProjectRef[];
  openFolder: (FolderRef & { parentId: string | null }) | null;
  openProject: ProjectRef | null;
  folderPath: TrailSeg[];
  view: "grid" | "list";
  canReorder: boolean;
  canMoveApps: boolean;
  canCreateFolder: boolean;
  canCreateProject: boolean;
  canManageAllFolders: boolean;
  canOrganizeProjects: boolean;
  canDeleteProjects: boolean;
  environments?: { id: string; name: string }[];
  leading?: ReactNode;
  /** What the server found when it rendered the page, so no App shows its stored status as live. */
  initialStates?: OverviewAppStateView[];
}

export type GridProps = AppsGridProps & {
  liveStates: ReadonlyMap<string, OverviewAppStateView>;
  onDeleted: (ids: string[]) => void;
  onRestored: (ids: string[]) => void;
};

export function gridClass(view: "grid" | "list"): string {
  return view === "list"
    ? "deplo-cards flex flex-col gap-3"
    : "deplo-cards grid gap-4 sm:grid-cols-2 xl:grid-cols-3";
}
