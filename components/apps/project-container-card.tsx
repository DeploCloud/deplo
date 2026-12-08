"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import {
  Boxes,
  FolderOpen,
  MoreHorizontal,
  Palette,
  Pencil,
  Trash2,
} from "lucide-react";
import { Bone, Skeleton } from "@/components/ui/skeleton";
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
import { ConfirmAction } from "@/components/shared/confirm-action";
import { FolderColorPicker } from "@/components/apps/folder-color-picker";
import { useBulkAppActions } from "@/components/apps/bulk-app-actions";
import { DeleteAppsOption } from "@/components/apps/delete-apps-option";
import { cn, readableTextColor, tintedCardStyle } from "@/lib/utils";
import { useOptimisticValue } from "@/components/shared/use-optimistic-value";
import {
  RenameInput,
  useInlineRename,
} from "@/components/shared/inline-rename";
import { gqlAction } from "@/lib/graphql-client";
import { projectHref } from "@/lib/overview-links";

export interface ProjectCardData {
  id: string;
  name: string;
  slug: string;
  color?: string | null;
  appCount: number;
  environmentCount: number;
  capabilities?: string[];
  migrationRunId?: string | null;
}

type MenuKit = {
  Item: React.ElementType;
  Separator: React.ElementType;
  Sub: React.ElementType;
  SubTrigger: React.ElementType;
  SubContent: React.ElementType;
};

export function ProjectContainerCard({
  project,
  view = "grid",
  canManage = true,
  dragHandle,
  dragActive = false,
  dropActive = false,
  onDeleted,
  onRestored,
}: {
  project: ProjectCardData;
  view?: "grid" | "list";
  canManage?: boolean;
  dragHandle?: React.ReactNode;
  dragActive?: boolean;
  dropActive?: boolean;
  onDeleted?: () => void;
  onRestored?: () => void;
}) {
  const t = useTranslations("overview.projectCard");
  const tk = useTranslations("overview.card");
  const tc = useTranslations("common");
  const router = useRouter();
  const [colorOpen, setColorOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [deleteApps, setDeleteApps] = React.useState(false);
  const rename = useInlineRename(
    project.id,
    project.name,
    `mutation($id: ID!, $name: String!) { renameProject(id: $id, name: $name) }`,
    t("renamed"),
  );
  const [shownColor, applyColor] = useOptimisticValue<string | null>(
    project.color ?? null,
  );
  const [draftColor, setDraftColor] = React.useState<string | null>(
    project.color ?? null,
  );

  const href = projectHref(project.id, view);
  const e = project.environmentCount;
  const s = project.appCount;

  const caps = project.capabilities ?? [];
  const bulk = useBulkAppActions({
    scope: { projectId: project.id },
    name: project.name,
    appCount: s,
    canControl: caps.includes("control_apps"),
    canDeploy: caps.includes("deploy_apps"),
  });
  const canDeleteApps = caps.includes("delete_apps");
  const countLabel = t("count", { count: s, environments: e });

  const tileStyle = shownColor
    ? { backgroundColor: shownColor, color: readableTextColor(shownColor) }
    : undefined;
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
          `mutation($id: ID!, $color: String) { setProjectColor(id: $id, color: $color) }`,
          { id: project.id, color: picked },
        ),
      { success: t("colourUpdated") },
    );
  }

  const menu = (K: MenuKit) => (
    <>
      <K.Item asChild>
        <Link href={href} className="cursor-pointer">
          <FolderOpen className="size-4" />
          {tk("open")}
        </Link>
      </K.Item>
      {bulk.items(K)}
      {canManage && (
        <>
          <K.Item onSelect={rename.start}>
            <Pencil className="size-4" />
            {tk("rename")}
          </K.Item>
          <K.Item
            onSelect={() => {
              setDraftColor(project.color ?? null);
              setColorOpen(true);
            }}
          >
            <Palette className="size-4" />
            {tk("changeColour")}
          </K.Item>
          <K.Separator />
          <K.Item variant="destructive" onSelect={() => setDeleteOpen(true)}>
            <Trash2 className="size-4" />
            {tk("delete")}
          </K.Item>
        </>
      )}
    </>
  );

  const actions = (
    <div className="pointer-events-auto relative z-10 flex items-center gap-1 self-center [&_button:hover]:bg-card-hover">
      {dragHandle}
      <DropdownMenu>
        <div
          data-card-actions
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        >
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t("menu")}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
        </div>
        <DropdownMenuContent align="end" className="w-44">
          {menu({
            Item: DropdownMenuItem,
            Separator: DropdownMenuSeparator,
            Sub: DropdownMenuSub,
            SubTrigger: DropdownMenuSubTrigger,
            SubContent: DropdownMenuSubContent,
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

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

  const tile = (
    <div
      className={cn(
        "flex size-9 shrink-0 items-center justify-center rounded-lg",
        shownColor ? "" : "bg-secondary text-muted-foreground",
      )}
      style={tileStyle}
    >
      <Boxes className="size-4.5" />
    </div>
  );

  const title = rename.editing ? (
    <RenameInput rename={rename} label={t("nameLabel")} />
  ) : (
    <span className="block truncate font-medium">{rename.name}</span>
  );

  const dialogs = canManage ? (
    <>
      <Dialog
        open={colorOpen}
        onOpenChange={(o) => {
          setColorOpen(o);
          if (!o) setDraftColor(project.color ?? null);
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
              idPrefix={`project-${project.id}`}
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setColorOpen(false)}>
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
        description={t.rich(deleteApps ? "deleteWithApps" : "deleteKeepApps", {
          name: project.name,
          strong: (c) => <strong>{c}</strong>,
        })}
        consequence={deleteApps ? tk("deleteConsequence") : undefined}
        confirmLabel={t("deleteConfirm")}
        successMessage={t("deleted")}
        optimistic
        extra={
          s > 0 && canDeleteApps ? (
            <DeleteAppsOption
              checked={deleteApps}
              onChange={setDeleteApps}
              count={s}
            />
          ) : undefined
        }
        onConfirm={async () => {
          onDeleted?.();
          const res = await gqlAction(
            `mutation($id: ID!, $deleteApps: Boolean) { deleteProject(id: $id, deleteApps: $deleteApps) }`,
            { id: project.id, deleteApps },
          );
          if (!res.ok) onRestored?.();
          router.refresh();
          return res;
        }}
      />
    </>
  ) : null;

  const card =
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
            <p className="mt-1 text-xs text-muted-foreground">{countLabel}</p>
          </div>
        </div>
        {actions}
        {dialogs}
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
              <p className="mt-1 text-xs text-muted-foreground">{countLabel}</p>
            </div>
          </div>
          {actions}
        </div>
        {dialogs}
      </Card>
    );

  if (project.migrationRunId)
    return (
      <div
        inert
        aria-busy
        title={t("migrating")}
        className="pointer-events-none animate-pulse opacity-70 select-none"
      >
        {card}
      </div>
    );

  return (
    <>
      {card}
      {bulk.dialog}
    </>
  );
}

/** A project or folder card while the Overview loads. */
export function ContainerCardSkeleton({
  view = "grid",
  count = "2 apps",
}: {
  view?: "grid" | "list";
  count?: string;
}) {
  const t = useTranslations("overview.projectCard");
  const tile = <Skeleton className="size-9 shrink-0 rounded-lg" />;
  const text = (
    <>
      <span className="block truncate font-medium">
        <Bone>{t("skeletonName")}</Bone>
      </span>
      <p className="mt-1 text-xs text-muted-foreground">
        <Bone>{count}</Bone>
      </p>
    </>
  );
  const actions = (
    <div className="pointer-events-auto relative z-10 flex items-center gap-1 self-center">
      <div>
        <Button variant="ghost" size="icon-sm" aria-label={t("menu")} disabled>
          <MoreHorizontal className="size-4" />
        </Button>
      </div>
    </div>
  );
  if (view === "list")
    return (
      <Card className="group relative flex items-center gap-4 p-4">
        <div className="pointer-events-none relative z-[1] flex min-w-0 flex-1 items-center gap-4">
          {tile}
          <div className="min-w-0 flex-1">{text}</div>
        </div>
        {actions}
      </Card>
    );
  return (
    <Card className="group relative flex flex-col gap-4 p-5">
      <div className="pointer-events-none relative z-[1] flex flex-1 items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {tile}
          <div className="min-w-0">{text}</div>
        </div>
        {actions}
      </div>
    </Card>
  );
}
