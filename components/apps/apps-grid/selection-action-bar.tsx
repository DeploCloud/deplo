"use client";

import type * as React from "react";
import { useTranslations } from "next-intl";
import { FLOATING_BAR } from "@/components/shared/floating-bar";
import {
  Boxes,
  ChevronDown,
  Folder,
  FolderInput,
  FolderOutput,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DROPDOWN_KIT, type MenuKit } from "../menu-kit";
import { BulkActionsIcon } from "../bulk-app-actions";
import { GroupIcon } from "../group-icon";
import type { FolderRef, ProjectRef } from "./grid-contract";

export interface SelectionBulk {
  count: number;
  appCount: number;
  canDelete: boolean;
  onClear: () => void;
  onDelete: () => void;
  onNewFolderWithSelection: () => void;
  onNewProjectWithSelection: () => void;
  moveTargets: FolderRef[];
  onMoveTo: (folderId: string | null) => void;
  projectTargets: ProjectRef[];
  onMoveToProject: (projectId: string) => void;
  /** Start, stop, restart and redeploy for the selected apps; folders and Projects in the selection are left out. */
  appActions: ((K: MenuKit) => React.ReactNode) | null;
}

function PillMenu({
  icon: Icon,
  label,
  contentClassName,
  children,
}: {
  icon: LucideIcon;
  label: string;
  contentClassName: string;
  children: React.ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm">
          <Icon className="size-4" />
          {label}
          <ChevronDown className="size-3.5 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={12}
        className={contentClassName}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SelectionActionBar({
  selection,
  canCreateFolder,
  canCreateProject,
  canMoveApps,
}: {
  selection: SelectionBulk;
  canCreateFolder: boolean;
  canCreateProject: boolean;
  canMoveApps: boolean;
}) {
  const t = useTranslations("overview.selection");
  const ts = useTranslations("shared.selection");
  const tb = useTranslations("overview.bulkActions");
  if (selection.count === 0) return null;
  const listClass = "max-h-72 w-52 overflow-y-auto";
  const folderItems = (
    <>
      <DropdownMenuItem onSelect={() => selection.onMoveTo(null)}>
        <FolderOutput className="size-4" />
        {t("ungrouped")}
      </DropdownMenuItem>
      {selection.moveTargets.length > 0 && <DropdownMenuSeparator />}
      {selection.moveTargets.map((f) => (
        <DropdownMenuItem key={f.id} onSelect={() => selection.onMoveTo(f.id)}>
          <GroupIcon color={f.color} />
          {f.name}
        </DropdownMenuItem>
      ))}
    </>
  );
  return (
    <div data-selection-bar="" className={FLOATING_BAR}>
      <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-border bg-popover/95 py-1.5 pr-1.5 pl-4 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-popover/80">
        <span className="text-sm font-medium whitespace-nowrap">
          {ts("selected", { count: selection.count })}
        </span>
        <span className="mx-1.5 h-5 w-px bg-border" />
        {selection.appActions && (
          <PillMenu
            icon={BulkActionsIcon}
            label={tb("actions")}
            contentClassName="w-44"
          >
            {selection.appActions(DROPDOWN_KIT)}
          </PillMenu>
        )}
        {selection.appCount > 0 && (canCreateFolder || canCreateProject) && (
          <PillMenu icon={Plus} label={t("new")} contentClassName="w-44">
            {canCreateFolder && (
              <DropdownMenuItem onSelect={selection.onNewFolderWithSelection}>
                <Folder className="size-4" />
                {t("folder")}
              </DropdownMenuItem>
            )}
            {canCreateProject && (
              <DropdownMenuItem onSelect={selection.onNewProjectWithSelection}>
                <Boxes className="size-4" />
                {t("project")}
              </DropdownMenuItem>
            )}
          </PillMenu>
        )}
        {canMoveApps && selection.appCount > 0 && (
          <PillMenu
            icon={FolderInput}
            label={t("moveTo")}
            contentClassName={
              selection.projectTargets.length > 0 ? "w-44" : listClass
            }
          >
            {selection.projectTargets.length > 0 ? (
              <>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Folder className="size-4" />
                    {t("folder")}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className={listClass}>
                    {folderItems}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Boxes className="size-4" />
                    {t("project")}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className={listClass}>
                    {selection.projectTargets.map((p) => (
                      <DropdownMenuItem
                        key={p.id}
                        onSelect={() => selection.onMoveToProject(p.id)}
                      >
                        <GroupIcon color={p.color} />
                        {p.name}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </>
            ) : (
              folderItems
            )}
          </PillMenu>
        )}
        {selection.canDelete && (
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive"
            onClick={selection.onDelete}
          >
            <Trash2 className="size-4" />
            {t("delete")}
          </Button>
        )}
        <span className="mx-1.5 h-5 w-px bg-border" />
        <Button
          variant="ghost"
          className="rounded-full!"
          size="icon-sm"
          aria-label={ts("clear")}
          onClick={selection.onClear}
        >
          <X className="size-4" />
        </Button>
      </div>
    </div>
  );
}
