"use client";

import * as React from "react";
import { useTranslations, type createTranslator } from "next-intl";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { DestinationCardView } from "@/components/storage/destination-actions";
import type { Messages } from "@/lib/i18n/catalog";
import { useFormats, type Formats } from "@/lib/i18n/format";
import { Fill } from "@/components/motion/fill";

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
      <Fill
        className={cn(
          "h-full transition-colors",
          full ? "bg-[var(--warning)]" : "bg-primary",
        )}
        width={`${shares.backups}%`}
      />
      <Fill
        className={cn(
          "h-full transition-colors",
          full ? "bg-[var(--warning)]/45" : "bg-ring",
        )}
        width={`${shares.other}%`}
      />
    </div>
  );
}

export function DestinationBar({ dest }: { dest: DestinationCardView }) {
  const t = useTranslations("backups.space");
  const f = useFormats();
  if (!measured(dest)) return null;
  const shares = spaceShares(
    dest.storedBytes,
    dest.freeBytes!,
    dest.totalBytes!,
  );
  return (
    <SimpleTooltip
      content={t("barTip", {
        backups: f.bytes(shares.backupBytes),
        other: f.bytes(shares.otherBytes),
        free: f.bytes(dest.freeBytes!),
      })}
    >
      <Bar shares={shares} />
    </SimpleTooltip>
  );
}

export function spaceLabel(
  dest: DestinationCardView,
  t: SpaceWords,
  f: Formats,
): string {
  if (!measured(dest)) return t("notMeasured");
  const shares = spaceShares(
    dest.storedBytes,
    dest.freeBytes!,
    dest.totalBytes!,
  );
  return t("label", {
    free: f.bytes(dest.freeBytes!),
    total: f.bytes(dest.totalBytes!),
    pct: Math.round(shares.usedPct),
  });
}

export function storedLabel(
  dest: DestinationCardView,
  t: SpaceWords,
  f: Formats,
): string {
  if (dest.storedCount === 0) return t("none");
  return t("stored", {
    size: f.bytes(dest.storedBytes),
    count: dest.storedCount,
  });
}

export function DestinationSpaceCell({ dest }: { dest: DestinationCardView }) {
  const t = useTranslations("backups.space");
  const f = useFormats();
  if (dest.kind !== "server")
    return (
      <span className="text-muted-foreground">
        {dest.storedCount === 0 ? "-" : f.bytes(dest.storedBytes)}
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
        backups: f.bytes(shares.backupBytes),
        free: f.bytes(dest.freeBytes!),
        total: f.bytes(dest.totalBytes!),
      })}
    >
      <span className="flex items-center gap-2">
        <Bar shares={shares} className="w-24" />
        <span className="tabular-nums">{Math.round(shares.usedPct)}%</span>
      </span>
    </SimpleTooltip>
  );
}
