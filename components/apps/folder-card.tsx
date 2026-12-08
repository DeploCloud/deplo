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
  FolderInput,
  MoreHorizontal,
  Palette,
  Pencil,
  Share2,
  Trash2,
} from "lucide-react";
import { Card } from "@/components/ui/card";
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
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { SimpleTooltip, MenuSubTooltip } from "@/components/ui/tooltip";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { FolderColorPicker } from "@/components/apps/folder-color-picker";
import { ShareFolderDialog } from "@/components/apps/share-folder-dialog";
import { useBulkAppActions } from "@/components/apps/bulk-app-actions";
import { DeleteAppsOption } from "@/components/apps/delete-apps-option";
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

type MenuKit = {
  Item: React.ElementType;
  Separator: React.ElementType;
  Sub: React.ElementType;
  SubTrigger: React.ElementType;
  SubContent: React.ElementType;
};

const DROPDOWN_KIT: MenuKit = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
};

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
  folders?: { id: string; name: string }[];
  onDeleted?: () => void;
  onRestored?: () => void;
}) {
  const t = useTranslations("overview.folderCard");
  const tc = useTranslations("common");
  const tk = useTranslations("overview.card");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleteApps, setDeleteApps] = React.useState(false);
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
  const canManageThisFolder = isAdminOverride || caps.includes("deploy");
  const canShare = isAdminOverride || (folder.isOwner ?? false);
  const canDeleteApps = isAdminOverride || caps.includes("delete_apps");
  const [draftColor, setDraftColor] = React.useState<string | null>(
    folder.color ?? null,
  );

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

  function onColorSubmit(e: React.FormEvent) {
    e.preventDefault();
    changeColor();
  }

  function changeColor() {
    const picked = draftColor;
    setColorOpen(false);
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
      {canManageThisFolder && (
        <>
          <SimpleTooltip content={t("renameTip")} side="left">
            <K.Item onSelect={rename.start}>
              <Pencil className="size-4" />
              {tk("rename")}
            </K.Item>
          </SimpleTooltip>
          <SimpleTooltip content={t("colourTip")} side="left">
            <K.Item
              onSelect={() => {
                setDraftColor(folder.color ?? null);
                setColorOpen(true);
              }}
            >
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
                        {f.name}
                      </K.Item>
                    </SimpleTooltip>
                  ))}
              </MenuSubTooltip>
            )}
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
          {canManageThisFolder && <K.Separator />}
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
    canManageThisFolder || canShare || bulk.available ? (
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
            <DropdownMenuContent align="end" className="w-44">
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
    canManageThisFolder || canShare ? (
      <>
        {canManageThisFolder && (
          <>
            <Dialog
              open={colorOpen}
              onOpenChange={(o) => {
                setColorOpen(o);
                if (!o) setDraftColor(folder.color ?? null);
              }}
            >
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{t("colourTitle")}</DialogTitle>
                </DialogHeader>
                <form className="grid gap-4" onSubmit={onColorSubmit}>
                  <FolderColorPicker
                    value={draftColor}
                    onChange={setDraftColor}
                    idPrefix={`folder-${folder.id}`}
                  />
                  <DialogFooter>
                    <Button
                      variant="outline"
                      onClick={() => setColorOpen(false)}
                    >
                      {tc("cancel")}
                    </Button>
                    <Button type="submit">{tc("save")}</Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>

            <ConfirmAction
              open={deleteOpen}
              onOpenChange={(o) => {
                setDeleteOpen(o);
                if (!o) setDeleteApps(false);
              }}
              title={t("deleteTitle")}
              description={t.rich(
                deleteApps ? "deleteWithApps" : "deleteKeepApps",
                {
                  name: folder.name,
                  strong: (c) => <strong>{c}</strong>,
                },
              )}
              consequence={deleteApps ? tk("deleteConsequence") : undefined}
              confirmLabel={t("deleteConfirm")}
              successMessage={t("deleted")}
              optimistic
              extra={
                count > 0 && canDeleteApps ? (
                  <DeleteAppsOption
                    checked={deleteApps}
                    onChange={setDeleteApps}
                    count={count}
                  />
                ) : undefined
              }
              onConfirm={async () => {
                onDeleted?.();
                const res = await gqlAction(
                  `mutation($id: ID!, $deleteApps: Boolean) { deleteFolder(id: $id, deleteApps: $deleteApps) }`,
                  { id: folder.id, deleteApps },
                );
                if (!res.ok) onRestored?.();
                router.refresh();
                return res;
              }}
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
