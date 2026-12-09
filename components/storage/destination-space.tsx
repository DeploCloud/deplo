"use client";

import * as React from "react";
import { useTranslations, type createTranslator } from "next-intl";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { cn, formatBytes } from "@/lib/utils";
import type { DestinationCardView } from "@/components/storage/destination-actions";
import type { Messages } from "@/lib/i18n/catalog";

// backups.space, from useTranslations.
type SpaceWords = ReturnType<
  typeof createTranslator<Messages, "backups.space">
>;

const FULL_PCT = 80;

interface Shares {
  backups: number;
  other: number;
  usedPct: number;
  used: number;
  backupBytes: number;
  otherBytes: number;
}

export function spaceShares(
  storedBytes: number,
  freeBytes: number,
  totalBytes: number,
): Shares {
  const used = Math.max(0, totalBytes - freeBytes);
  const backupBytes = Math.min(storedBytes, used);
  const otherBytes = Math.max(0, used - backupBytes);
  return {
    backups: (backupBytes / totalBytes) * 100,
    other: (otherBytes / totalBytes) * 100,
    usedPct: (used / totalBytes) * 100,
    used,
    backupBytes,
    otherBytes,
  };
}

export function measured(dest: DestinationCardView): boolean {
  return dest.freeBytes !== null && Boolean(dest.totalBytes);
}

function Bar({ shares, className }: { shares: Shares; className?: string }) {
  const full = shares.usedPct > FULL_PCT;
  return (
    <div
      className={cn(
        "flex h-1.5 w-full overflow-hidden rounded-full bg-secondary",
        className,
      )}
    >
      <div
        className={cn(
          "h-full transition-all",
          full ? "bg-[var(--warning)]" : "bg-primary",
        )}
        style={{ width: `${shares.backups}%` }}
      />
      <div
        className={cn(
          "h-full transition-all",
          full ? "bg-[var(--warning)]/45" : "bg-ring",
        )}
        style={{ width: `${shares.other}%` }}
      />
    </div>
  );
}

export function DestinationBar({ dest }: { dest: DestinationCardView }) {
  const t = useTranslations("backups.space");
  if (!measured(dest)) return null;
  const shares = spaceShares(
    dest.storedBytes,
    dest.freeBytes!,
    dest.totalBytes!,
  );
  return (
    <SimpleTooltip
      content={t("barTip", {
        backups: formatBytes(shares.backupBytes),
        other: formatBytes(shares.otherBytes),
        free: formatBytes(dest.freeBytes!),
      })}
    >
      <Bar shares={shares} />
    </SimpleTooltip>
  );
}

export function spaceLabel(dest: DestinationCardView, t: SpaceWords): string {
  if (!measured(dest)) return t("notMeasured");
  const shares = spaceShares(
    dest.storedBytes,
    dest.freeBytes!,
    dest.totalBytes!,
  );
  return t("label", {
    free: formatBytes(dest.freeBytes!),
    total: formatBytes(dest.totalBytes!),
    pct: Math.round(shares.usedPct),
  });
}

export function storedLabel(dest: DestinationCardView, t: SpaceWords): string {
  if (dest.storedCount === 0) return t("none");
  return t("stored", {
    size: formatBytes(dest.storedBytes),
    count: dest.storedCount,
  });
}

export function DestinationSpaceCell({ dest }: { dest: DestinationCardView }) {
  const t = useTranslations("backups.space");
  if (dest.kind !== "server")
    return (
      <span className="text-muted-foreground">
        {dest.storedCount === 0 ? "—" : formatBytes(dest.storedBytes)}
      </span>
    );
  if (!measured(dest))
    return (
      <span className="text-muted-foreground">{t("notMeasuredCell")}</span>
    );
  const shares = spaceShares(
    dest.storedBytes,
    dest.freeBytes!,
    dest.totalBytes!,
  );
  return (
    <SimpleTooltip
      content={t("cellTip", {
        backups: formatBytes(shares.backupBytes),
        free: formatBytes(dest.freeBytes!),
        total: formatBytes(dest.totalBytes!),
      })}
    >
      <span className="flex items-center gap-2">
        <Bar shares={shares} className="w-24" />
        <span className="tabular-nums">{Math.round(shares.usedPct)}%</span>
      </span>
    </SimpleTooltip>
  );
}
