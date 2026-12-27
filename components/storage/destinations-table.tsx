"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { useTranslations } from "next-intl";
import { Cloud, KeyRound, Lock, Logs, Server, ShieldOff } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SortableHead, useTableSort } from "@/components/ui/table-sort";
import { StatusDot } from "@/components/shared/status-badge";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { OptimisticList } from "@/components/shared/optimistic-list";
import { selectableProps } from "@/components/shared/card-selection";
import { PendingRows } from "@/components/shared/pending-create";
import { DestinationSpaceCell } from "@/components/storage/destination-space";
import { downloadRecoveryKey } from "@/components/storage/recovery-key";
import {
  firstLine,
  useDestinationActions,
  type DestinationCardView,
} from "@/components/storage/destination-actions";
import { cn } from "@/lib/utils";
import { useFormats } from "@/lib/i18n/format";

const DESTINATION_SORT = {
  name: (d: DestinationCardView) => d.name,
  kind: (d: DestinationCardView) => (d.kind === "server" ? "Server" : "S3"),
  where: (d: DestinationCardView) => d.where,
  space: (d: DestinationCardView) => d.storedBytes,
  lastTest: (d: DestinationCardView) =>
    d.lastTestAt ? Date.parse(d.lastTestAt) : null,
};

export function DestinationsTable({
  destinations,
  canManage,
  selected,
  onSelect,
}: {
  destinations: DestinationCardView[];
  canManage: boolean;
  selected: Set<string>;
  onSelect: (
    id: string,
    e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
  ) => boolean;
}) {
  const t = useTranslations("backups.columns");
  const { rows, sort, toggle } = useTableSort(destinations, DESTINATION_SORT);
  return (
    <div className="rounded-xl border border-border">
      <Table>
        <TableHeader>
          <TableRow>
            <SortableHead column="name" sort={sort} onSort={toggle}>
              {t("name")}
            </SortableHead>
            <SortableHead column="kind" sort={sort} onSort={toggle}>
              {t("kind")}
            </SortableHead>
            <SortableHead column="where" sort={sort} onSort={toggle}>
              {t("where")}
            </SortableHead>
            <SortableHead column="space" sort={sort} onSort={toggle}>
              {t("space")}
            </SortableHead>
            <SortableHead column="lastTest" sort={sort} onSort={toggle}>
              {t("lastTest")}
            </SortableHead>
            <TableHead className="text-right">{t("actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <OptimisticList>
            {rows.map((dest) => (
              <DestinationRow
                key={dest.id}
                dest={dest}
                canManage={canManage}
                selected={selected.has(dest.id)}
                onSelect={onSelect}
              />
            ))}
          </OptimisticList>
          <PendingRows columns={6} />
        </TableBody>
      </Table>
    </div>
  );
}

function DestinationRow({
  dest,
  canManage,
  selected,
  onSelect,
}: {
  dest: DestinationCardView;
  canManage: boolean;
  selected: boolean;
  onSelect: (
    id: string,
    e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
  ) => boolean;
}) {
  const t = useTranslations("backups");
  const tk = useTranslations("backups.recoveryKey");
  const f = useFormats();
  const router = useRouter();
  const { openLog, menu, dialogs } = useDestinationActions({ dest, canManage });
  const isServer = dest.kind === "server";

  return (
    <TableRow
      {...selectableProps(dest.id, (e) => onSelect(dest.id, e))}
      className={cn(
        selected && "bg-primary-wash-strong hover:bg-primary-wash-strong",
      )}
    >
      <TableCell className="font-medium">
        <span className="flex items-center gap-2">
          <StatusDot status={dest.status} />
          <span className="truncate">{dest.name}</span>
          {!dest.encrypted && (
            <SimpleTooltip content={t("destination.notEncryptedTip")}>
              <ShieldOff className="size-3.5 shrink-0 text-[var(--warning)]" />
            </SimpleTooltip>
          )}
          {dest.encrypted && canManage && !dest.recoveryKeySavedAt && (
            <SimpleTooltip content={t("destination.keyNotSavedTip")}>
              <button
                type="button"
                aria-label={t("destination.downloadKey")}
                onClick={() =>
                  void downloadRecoveryKey(dest.id, tk).then(
                    (ok) => ok && router.refresh(),
                  )
                }
              >
                <KeyRound className="size-3.5 shrink-0 text-[var(--warning)]" />
              </button>
            </SimpleTooltip>
          )}
          {dest.lastTestError && canManage && (
            <SimpleTooltip content={firstLine(dest.lastTestError)}>
              <button
                type="button"
                aria-label={t("destination.openLogLabel")}
                onClick={openLog}
              >
                <Logs className="size-3.5 shrink-0 text-destructive" />
              </button>
            </SimpleTooltip>
          )}
          {dest.encrypted && dest.recoveryKeySavedAt && (
            <SimpleTooltip content={t("destination.keySavedTip")}>
              <Lock className="size-3.5 shrink-0 text-muted-foreground" />
            </SimpleTooltip>
          )}
        </span>
      </TableCell>
      <TableCell className="text-muted-foreground">
        <span className="flex items-center gap-1.5">
          {isServer ? (
            <Server className="size-3.5 shrink-0" />
          ) : (
            <Cloud className="size-3.5 shrink-0" />
          )}
          {isServer ? t("create.server") : "S3"}
        </span>
      </TableCell>
      <TableCell className="max-w-[22rem] truncate font-mono text-xs text-muted-foreground">
        {dest.where}
      </TableCell>
      <TableCell className="text-xs">
        <DestinationSpaceCell dest={dest} />
      </TableCell>
      <TableCell
        className="text-xs text-muted-foreground"
        suppressHydrationWarning
      >
        {dest.lastTestAt ? f.timeAgo(dest.lastTestAt) : t("destination.never")}
      </TableCell>
      <TableCell className="text-right">
        {menu}
        {dialogs}
      </TableCell>
    </TableRow>
  );
}
