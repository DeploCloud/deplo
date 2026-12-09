"use client";

import {
  Archive,
  CalendarClock,
  ChevronDown,
  Play,
  Upload,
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

export function BackUpMenu({
  canManage,
  canRestore,
  noDestinations,
  onRunNow,
  onNewSchedule,
  onRestoreFromFile,
}: {
  canManage: boolean;
  canRestore: boolean;
  noDestinations: boolean;
  onRunNow: () => void;
  onNewSchedule: () => void;
  onRestoreFromFile: () => void;
}) {
  const t = useTranslations("backups");
  const blocked = !canManage
    ? null
    : noDestinations
      ? t("menu.addDestinationFirst")
      : null;
  const runBlocked = !canManage ? t("denied.run") : blocked;
  const scheduleBlocked = !canManage ? t("denied.schedule") : blocked;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm">
          <Archive className="size-4" />
          {t("menu.backUp")}
          <ChevronDown className="size-3.5 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <MenuAction
          disabled={!!runBlocked}
          tooltip={runBlocked ?? t("menu.backUpNowTip")}
        >
          <DropdownMenuItem disabled={!!runBlocked} onSelect={onRunNow}>
            <Play className="size-4" />
            {t("menu.backUpNow")}
          </DropdownMenuItem>
        </MenuAction>
        <MenuAction
          disabled={!!scheduleBlocked}
          tooltip={scheduleBlocked ?? t("menu.newScheduleTip")}
        >
          <DropdownMenuItem
            disabled={!!scheduleBlocked}
            onSelect={onNewSchedule}
          >
            <CalendarClock className="size-4" />
            {t("menu.newSchedule")}
          </DropdownMenuItem>
        </MenuAction>
        <DropdownMenuSeparator />
        <MenuAction
          disabled={!canRestore}
          tooltip={
            canRestore ? t("menu.restoreFromFileTip") : t("denied.restore")
          }
        >
          <DropdownMenuItem disabled={!canRestore} onSelect={onRestoreFromFile}>
            <Upload className="size-4" />
            {t("menu.restoreFromFile")}
          </DropdownMenuItem>
        </MenuAction>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
