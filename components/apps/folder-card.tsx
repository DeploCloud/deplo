"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import {
  CircleAlert,
  Folder,
  FolderOpen,
  FolderOutput,
  FolderInput,
  MoreHorizontal,
  Palette,
  Pencil,
  Share2,
  Trash2,
} from "lucide-react";
import { GroupIcon } from "./group-icon";
import type { FolderRef } from "./apps-grid/grid-contract";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DROPDOWN_KIT, type MenuKit } from "@/components/apps/menu-kit";
import { Button } from "@/components/ui/button";
import { SimpleTooltip, MenuSubTooltip } from "@/components/ui/tooltip";
import { ColorPickerDialog } from "@/components/apps/folder-color-picker";
import { onDemand } from "@/components/shared/on-demand";
import { useBulkAppActions } from "@/components/apps/bulk-app-actions";
import { DeleteGroupDialog } from "@/components/apps/delete-group-dialog";
import { cn, readableTextColor, tintedCardStyle } from "@/lib/utils";
import { useOptimisticValue } from "@/components/shared/use-optimistic-value";
import {
  RenameInput,
  useInlineRename,
} from "@/components/shared/inline-rename";
import { gqlAction } from "@/lib/graphql-client";
import { folderHref } from "@/lib/overview-links";

export interface FolderCardData {
  id: string;
  name: string;
  appCount: number;
  subfolderCount?: number;
  failingCount?: number;
  color?: string | null;
  capabilities?: string[];
  isOwner?: boolean;
  ownerUserId?: string | null;
  parentId?: string | null;
}

export { folderHref };

const ShareFolderDialog = onDemand(() =>
  import("@/components/apps/share-folder-dialog").then(
    (m) => m.ShareFolderDialog,
  ),
);

export function FolderCard({
  folder,
  view = "grid",
  isAdminOverride = false,
  dragHandle,
  dragActive = false,
  dropActive = false,
  folders,
  onDeleted,
  onRestored,
}: {
  folder: FolderCardData;
  view?: "grid" | "list";
  isAdminOverride?: boolean;
  dragHandle?: React.ReactNode;
  dragActive?: boolean;
  dropActive?: boolean;
  folders?: FolderRef[];
  onDeleted?: () => void;
  onRestored?: () => void;
}) {
  const t = useTranslations("overview.folderCard");
  const tk = useTranslations("overview.card");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [colorOpen, setColorOpen] = React.useState(false);
  const [shareOpen, setShareOpen] = React.useState(false);
  const rename = useInlineRename(
    folder.id,
    folder.name,
    `mutation($id: ID!, $name: String!) { renameFolder(id: $id, name: $name) }`,
    t("renamed"),
  );
  const [shownColor, applyColor] = useOptimisticValue<string | null>(
    folder.color ?? null,
  );

  const caps = folder.capabilities ?? [];
  const canOrganize = caps.includes("organize_folders");
  const canDelete = caps.includes("delete_folders");
  const canShare = isAdminOverride || (folder.isOwner ?? false);
  const canDeleteApps = isAdminOverride || caps.includes("delete_apps");

  const href = folderHref(folder.id, view);
  const count = folder.appCount;
  const subCount = folder.subfolderCount ?? 0;
  const countLabel =
    subCount > 0
      ? t("countWithFolders", { count, folders: subCount })
      : t("count", { count });

  const bulk = useBulkAppActions({
    scope: { folderId: folder.id },
    name: folder.name,
    appCount: count,
    canControl: caps.includes("control_apps"),
    canDeploy: caps.includes("deploy_apps"),
  });

  const tileColored = Boolean(shownColor);
  const tileStyle = shownColor
    ? {
        backgroundColor: shownColor,
        color: readableTextColor(shownColor),
      }
    : undefined;
  const tileClass = tileColored ? "" : "bg-secondary text-muted-foreground";
  const cardStyle = tintedCardStyle(shownColor);

  function changeColor(picked: string | null) {
    applyColor(
      picked,
      () =>
        gqlAction(
          `mutation($id: ID!, $color: String) { setFolderColor(id: $id, color: $color) }`,
          { id: folder.id, color: picked },
        ),
      { success: t("colourUpdated") },
    );
  }

  function moveTo(parentId: string | null) {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($id: ID!, $parentId: ID) { moveFolder(id: $id, parentId: $parentId) }`,
        { id: folder.id, parentId },
      );
      if (res.ok) {
        toast.success(parentId ? t("moved") : t("movedToTop"));
        router.refresh();
      } else toast.error(res.error);
    });
  }

  const menu = (K: MenuKit) => (
    <>
      <SimpleTooltip content={t("openTip")} side="left">
        <K.Item asChild>
          <Link href={href} className="cursor-pointer">
            <FolderOpen className="size-4" />
            {tk("open")}
          </Link>
        </K.Item>
      </SimpleTooltip>
      {bulk.items(K)}
      {canOrganize && (
        <>
          <SimpleTooltip content={t("renameTip")} side="left">
            <K.Item onSelect={rename.start}>
              <Pencil className="size-4" />
              {tk("rename")}
            </K.Item>
          </SimpleTooltip>
          <SimpleTooltip content={t("colourTip")} side="left">
            <K.Item onSelect={() => setColorOpen(true)}>
              <Palette className="size-4" />
              {tk("changeColour")}
            </K.Item>
          </SimpleTooltip>
          {folders &&
            (folder.parentId != null ||
              folders.some((f) => f.id !== folder.id)) && (
              <MenuSubTooltip
                Sub={K.Sub}
                SubTrigger={K.SubTrigger}
                SubContent={K.SubContent}
                content={t("moveTip")}
                subContentClassName="max-h-72 overflow-y-auto"
                trigger={
                  <>
                    <FolderInput className="size-4" />
                    {t("moveToFolder")}
                  </>
                }
              >
                {folder.parentId != null && (
                  <>
                    <SimpleTooltip content={t("topLevelTip")} side="left">
                      <K.Item onSelect={() => moveTo(null)} disabled={pending}>
                        <FolderOutput className="size-4" />
                        {t("topLevel")}
                      </K.Item>
                    </SimpleTooltip>
                    {folders.some((f) => f.id !== folder.id) && <K.Separator />}
                  </>
                )}
                {folders
                  .filter((f) => f.id !== folder.id)
                  .map((f) => (
                    <SimpleTooltip
                      key={f.id}
                      content={t("moveInto", { name: f.name })}
                      side="left"
                    >
                      <K.Item
                        onSelect={() => moveTo(f.id)}
                        disabled={pending || f.id === folder.parentId}
                      >
                        <GroupIcon color={f.color} />
                        {f.name}
                      </K.Item>
                    </SimpleTooltip>
                  ))}
              </MenuSubTooltip>
            )}
        </>
      )}
      {canDelete && (
        <>
          <K.Separator />
          <SimpleTooltip content={t("deleteTip")} side="left">
            <K.Item variant="destructive" onSelect={() => setDeleteOpen(true)}>
              <Trash2 className="size-4" />
              {tk("delete")}
            </K.Item>
          </SimpleTooltip>
        </>
      )}
      {canShare && (
        <>
          {(canOrganize || canDelete) && <K.Separator />}
          <SimpleTooltip content={t("shareTip")} side="left">
            <K.Item onSelect={() => setShareOpen(true)}>
              <Share2 className="size-4" />
              {t("share")}
            </K.Item>
          </SimpleTooltip>
        </>
      )}
    </>
  );

  const actions =
    canOrganize || canDelete || canShare || bulk.available ? (
      <div className="pointer-events-auto relative z-10 flex items-center gap-1 self-center [&_button:hover]:bg-card-hover">
        {dragHandle}
        <div
          data-card-actions
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t("menu")}>
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              {menu(DROPDOWN_KIT)}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    ) : null;

  const overlayLink = (
    <Link
      href={href}
      aria-label={t("openNamed", { name: rename.name })}
      tabIndex={dragActive ? -1 : undefined}
      aria-hidden={dragActive || undefined}
      className={cn(
        "absolute inset-0 z-0 rounded-xl",
        dragActive ? "pointer-events-none cursor-default" : "cursor-pointer",
      )}
    />
  );

  const title = rename.editing ? (
    <RenameInput rename={rename} label={t("nameLabel")} />
  ) : (
    <span className="block truncate font-medium">{rename.name}</span>
  );

  const dialogs =
    canOrganize || canDelete || canShare ? (
      <>
        {(canOrganize || canDelete) && (
          <>
            <ColorPickerDialog
              open={colorOpen}
              onOpenChange={setColorOpen}
              title={t("colourTitle")}
              value={folder.color ?? null}
              idPrefix={`folder-${folder.id}`}
              onSave={changeColor}
            />

            <DeleteGroupDialog
              kind="folder"
              id={folder.id}
              name={folder.name}
              appCount={count}
              canDeleteApps={canDeleteApps}
              open={deleteOpen}
              onOpenChange={setDeleteOpen}
              onDeleted={onDeleted}
              onRestored={onRestored}
            />
          </>
        )}
        {canShare && (
          <ShareFolderDialog
            folderId={folder.id}
            folderName={folder.name}
            open={shareOpen}
            onOpenChange={setShareOpen}
          />
        )}
      </>
    ) : null;

  const failing = folder.failingCount ?? 0;
  const tile = (
    <div
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-lg",
        tileClass,
      )}
      style={tileStyle}
    >
      <Folder className="size-4.5" />
    </div>
  );
  const subtitle = (
    <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
      {countLabel}
      {failing > 0 && (
        <span className="flex items-center gap-1 text-destructive">
          <span aria-hidden className="text-muted-foreground/40">
            ·
          </span>
          <CircleAlert className="size-3.5" />
          {t("failing", { count: failing })}
        </span>
      )}
    </p>
  );

  const cardInner =
    view === "list" ? (
      <Card
        style={cardStyle}
        className={cn(
          "group relative flex items-center gap-4 p-4 transition-colors hover:border-foreground/20",
          dropActive && "border-primary ring-2 ring-primary/40",
        )}
      >
        {overlayLink}
        <div className="pointer-events-none relative z-[1] flex min-w-0 flex-1 items-center gap-4">
          {tile}
          <div className="min-w-0 flex-1">
            {title}
            {subtitle}
          </div>
        </div>
        {actions}
      </Card>
    ) : (
      <Card
        style={cardStyle}
        className={cn(
          "group relative flex flex-col gap-4 p-5 transition-colors hover:border-foreground/20",
          dropActive && "border-primary ring-2 ring-primary/40",
        )}
      >
        {overlayLink}
        <div className="pointer-events-none relative z-[1] flex flex-1 items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {tile}
            <div className="min-w-0">
              {title}
              {subtitle}
            </div>
          </div>
          {actions}
        </div>
      </Card>
    );

  return (
    <>
      {cardInner}
      {dialogs}
      {bulk.dialog}
    </>
  );
}
