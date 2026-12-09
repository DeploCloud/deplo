"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import { MoreHorizontal, Pencil, Settings, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { DeleteDatabaseDialog } from "@/components/storage/delete-database-dialog";
import { useNeedsCapability } from "@/components/apps/app-capabilities";

export const RENAME_DATABASE = `mutation($id: ID!, $name: String!) { renameDatabase(id: $id, name: $name) { id } }`;

export function DatabaseActionsMenu({
  id,
  name,
  canConfigure,
  canDelete,
  onRename,
}: {
  id: string;
  name: string;
  canConfigure: boolean;
  canDelete: boolean;
  onRename: () => void;
}) {
  const t = useTranslations("databases.menu");
  const ta = useTranslations("databases.actions");
  const tn = useTranslations("shell.nav.label");
  const td = useTranslations("databases.delete");
  const needsCapability = useNeedsCapability();
  const router = useRouter();
  const [deleteOpen, setDeleteOpen] = React.useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon-sm" aria-label={t("label")}>
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <SimpleTooltip
            content={
              canConfigure
                ? t("renameTip")
                : needsCapability("configure_databases")
            }
            side="left"
          >
            <DropdownMenuItem onSelect={onRename} disabled={!canConfigure}>
              <Pencil className="size-4" />
              {ta("rename")}
            </DropdownMenuItem>
          </SimpleTooltip>
          <SimpleTooltip content={t("settingsTip")} side="left">
            <DropdownMenuItem asChild>
              <Link
                href={`/storage/databases/${id}/settings`}
                className="cursor-pointer"
              >
                <Settings className="size-4" />
                {tn("settings")}
              </Link>
            </DropdownMenuItem>
          </SimpleTooltip>
          <DropdownMenuSeparator />
          <SimpleTooltip
            content={
              canDelete ? t("deleteTip") : needsCapability("delete_databases")
            }
            side="left"
          >
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => setDeleteOpen(true)}
              disabled={!canDelete}
            >
              <Trash2 className="size-4" />
              {td("confirm")}
            </DropdownMenuItem>
          </SimpleTooltip>
        </DropdownMenuContent>
      </DropdownMenu>

      <DeleteDatabaseDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        databaseId={id}
        databaseName={name}
        onDeleted={() => router.push("/storage")}
      />
    </>
  );
}
