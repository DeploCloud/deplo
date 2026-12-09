"use client";

import {
  Download,
  MoreHorizontal,
  RotateCcw,
  Square,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MenuAction } from "./menu-action";

export function RunMenu({
  href,
  running,
  ok,
  canRestore,
  canDelete = false,
  canManage = false,
  onRestore,
  onDelete,
  onCancel,
}: {
  href: string | null;
  running: boolean;
  ok: boolean;
  canRestore: boolean;
  canDelete?: boolean;
  canManage?: boolean;
  onRestore?: () => void;
  onDelete?: () => void;
  onCancel?: () => void;
}) {
  const t = useTranslations("backups");
  const ts = useTranslations("shared");
  const canDownload = ok && canRestore && href !== null;
  function reason(verb: "download" | "restore") {
    if (!canRestore) return t(`denied.${verb}`);
    if (running) return t("actions.stillRunning");
    if (!ok)
      return verb === "download"
        ? t("actions.onlySuccessDownload")
        : t("actions.onlySuccessRestore");
    return verb === "restore"
      ? t("actions.restoreTip")
      : t("actions.downloadTip");
  }
  function deleteReason() {
    if (!canDelete) return t("denied.delete");
    if (running) return t("actions.stillRunning");
    return t("actions.deleteTip");
  }
  const downloadLabel = (
    <>
      <Download className="size-4" />
      {ts("download")}
    </>
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t("actions.menu")}>
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <MenuAction disabled={!canDownload} tooltip={reason("download")}>
          <DropdownMenuItem asChild={canDownload} disabled={!canDownload}>
            {canDownload ? (
              <a href={href} download>
                {downloadLabel}
              </a>
            ) : (
              downloadLabel
            )}
          </DropdownMenuItem>
        </MenuAction>
        <MenuAction disabled={!ok || !canRestore} tooltip={reason("restore")}>
          <DropdownMenuItem
            disabled={!ok || !canRestore}
            onSelect={() => onRestore?.()}
          >
            <RotateCcw className="size-4" />
            {t("actions.restore")}
          </DropdownMenuItem>
        </MenuAction>
        {running && onCancel && (
          <MenuAction
            disabled={!canManage}
            tooltip={canManage ? t("actions.stopTip") : t("denied.stop")}
          >
            <DropdownMenuItem disabled={!canManage} onSelect={onCancel}>
              <Square className="size-4" />
              {t("actions.stop")}
            </DropdownMenuItem>
          </MenuAction>
        )}
        <DropdownMenuSeparator />
        <MenuAction disabled={!canDelete || running} tooltip={deleteReason()}>
          <DropdownMenuItem
            variant="destructive"
            disabled={!canDelete || running}
            onSelect={() => onDelete?.()}
          >
            <Trash2 className="size-4" />
            {t("actions.delete")}
          </DropdownMenuItem>
        </MenuAction>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
