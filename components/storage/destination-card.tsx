"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { useTranslations } from "next-intl";
import { Cloud, Lock, Logs, RotateCw, Server, ShieldOff } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BetaChip } from "@/components/shared/beta-chip";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { RecoveryKeyNudge } from "@/components/storage/recovery-key";
import {
  DestinationBar,
  spaceLabel,
  storedLabel,
} from "@/components/storage/destination-space";
import {
  firstLine,
  PROVIDER_LABEL,
  useDestinationActions,
  type DestinationCardView,
} from "@/components/storage/destination-actions";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

export function DestinationCard({
  dest,
  canManage,
}: {
  dest: DestinationCardView;
  canManage: boolean;
}) {
  const t = useTranslations("backups.destination");
  const tsp = useTranslations("backups.space");
  const f = useFormats();
  const router = useRouter();
  const { pending, test, openLog, menu, dialogs } = useDestinationActions({
    dest,
    canManage,
  });
  const isServer = dest.kind === "server";
  const encrypted = dest.encrypted;

  return (
    <>
      <Card>
        <CardContent className="space-y-4 p-5">
          <div className="flex items-start justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary">
                {isServer ? (
                  <Server className="size-5" />
                ) : (
                  <Cloud className="size-5" />
                )}
              </div>
              <div className="min-w-0">
                <p className="truncate font-medium">{dest.name}</p>
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="truncate">
                    {isServer
                      ? (dest.serverName ?? t("removedServer"))
                      : dest.provider === "other"
                        ? t("s3Compatible")
                        : (PROVIDER_LABEL[dest.provider ?? ""] ??
                          dest.provider)}
                  </span>
                  {isServer && <BetaChip className="px-1.5 py-0" />}
                  {encrypted && (
                    <SimpleTooltip content={t("encryptedTip")}>
                      <Badge
                        variant="muted"
                        className="px-1.5 py-0 text-[10px] font-normal"
                      >
                        <Lock className="size-3" />
                        {t("encrypted")}
                      </Badge>
                    </SimpleTooltip>
                  )}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <StatusBadge status={dest.status} />
              {menu}
            </div>
          </div>

          {isServer && <DestinationBar dest={dest} />}

          <dl className="grid gap-1 text-xs">
            {isServer ? (
              <>
                <Row label={t("folder")}>
                  <span className="truncate font-mono">
                    {dest.resolvedPath ?? t("notSetUp")}
                  </span>
                </Row>
                <Row label={t("space")}>{spaceLabel(dest, tsp, f)}</Row>
              </>
            ) : (
              <>
                <Row label={t("bucket")}>
                  <span className="truncate font-mono">
                    {dest.bucket}
                    <span className="text-muted-foreground">
                      {dest.region ? ` · ${dest.region}` : ""}
                    </span>
                  </span>
                </Row>
                <Row label={t("endpoint")}>
                  <span className="truncate font-mono">{dest.endpoint}</span>
                </Row>
              </>
            )}
            <Row label={t("backups")}>{storedLabel(dest, tsp, f)}</Row>
            <Row label={isServer ? t("measured") : t("tested")}>
              <span className="flex min-w-0 items-center gap-1">
                <span className="truncate" suppressHydrationWarning>
                  {dest.lastTestAt ? f.timeAgo(dest.lastTestAt) : t("never")}
                </span>
                {canManage && (
                  <SimpleTooltip content={t("measureTip")}>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("test")}
                      className="-my-1 size-6"
                      disabled={pending}
                      onClick={test}
                    >
                      <Spinner
                        icon={RotateCw}
                        spinning={pending}
                        className="size-3"
                      />
                    </Button>
                  </SimpleTooltip>
                )}
              </span>
            </Row>
            <Row label={t("added")}>
              <span suppressHydrationWarning>{f.timeAgo(dest.createdAt)}</span>
            </Row>
          </dl>

          {!encrypted && (
            <div className="flex w-full items-start gap-2 rounded-xl border border-[var(--warning)]/30 bg-[var(--warning)]/5 p-3 text-left">
              <ShieldOff className="mt-0.5 size-3.5 shrink-0 text-[var(--warning)]" />
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block text-xs font-medium">
                  {t("notEncryptedTitle")}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {t("notEncryptedBody")}
                </span>
              </span>
            </div>
          )}

          {encrypted && canManage && !dest.recoveryKeySavedAt && (
            <RecoveryKeyNudge
              destinationId={dest.id}
              onSaved={() => router.refresh()}
            />
          )}

          {dest.lastTestError && canManage && (
            <button
              type="button"
              onClick={openLog}
              className="flex w-full items-start gap-2 rounded-xl border border-destructive/30 bg-destructive-wash p-3 text-left transition-colors hover:bg-destructive-wash-strong"
            >
              <Logs className="mt-0.5 size-3.5 shrink-0 text-destructive" />
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block truncate text-xs text-destructive">
                  {firstLine(dest.lastTestError)}
                </span>
                <span
                  className="block text-xs text-muted-foreground"
                  suppressHydrationWarning
                >
                  {dest.lastTestAt
                    ? t("lastTested", { when: f.timeAgo(dest.lastTestAt) })
                    : t("openConnectionLog")}
                </span>
              </span>
            </button>
          )}
        </CardContent>
      </Card>
      {dialogs}
    </>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="w-16 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 truncate">{children}</dd>
    </div>
  );
}
