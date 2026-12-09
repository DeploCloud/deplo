"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Activity, TriangleAlert } from "lucide-react";
import { StatusDot } from "@/components/shared/status-badge";
import { StatCard } from "@/components/storage/database-stats";
import { useDatabaseRuntime } from "@/components/storage/use-database-runtime";
import { useLiveDatabaseStatus } from "@/components/storage/database-live-status";
import { databaseDisplayStatus } from "@/lib/databases/display-status";
import type { DatabaseStatus } from "@/lib/types/database";
import { useFormats } from "@/lib/i18n/format";

export function DatabaseRelabelNotice({
  id,
  status,
}: {
  id: string;
  status: DatabaseStatus;
}) {
  const t = useTranslations("databases.health");
  const live = useLiveDatabaseStatus(status);
  const { runtime } = useDatabaseRuntime(id, { enabled: live === "running" });
  if (!runtime || runtime.unreachable || runtime.total > 0) return null;

  return (
    <div className="flex items-start gap-2 rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-3 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" />
      <div>
        <p className="font-medium">{t("relabelTitle")}</p>
        <p className="mt-1 text-muted-foreground">
          {t.rich("relabelBody", {
            strong: (c) => (
              <strong className="font-medium text-foreground">{c}</strong>
            ),
          })}
        </p>
      </div>
    </div>
  );
}

export function DatabaseHealthStat({
  id,
  status,
}: {
  id: string;
  status: DatabaseStatus;
}) {
  const t = useTranslations("databases.health");
  const ts = useTranslations("shared.status");
  const f = useFormats();
  const live = useLiveDatabaseStatus(status);
  const { runtime, failed } = useDatabaseRuntime(id, {
    enabled: live === "running",
  });
  const shown = databaseDisplayStatus(live, runtime);
  const container = runtime?.containers?.[0];

  const health = container?.health;
  const value =
    live !== "running" || failed || runtime?.unreachable
      ? "-"
      : health === "healthy"
        ? t("healthy")
        : health === "unhealthy"
          ? ts("unhealthy")
          : health === "starting"
            ? ts("starting")
            : t("noHealthcheck");

  const restarts = container?.restartCount ?? 0;
  // 0 means never started OR an agent older than the field - either way, no uptime to claim.
  const startedAt = container?.startedAtUnix ?? 0;

  return (
    <StatCard
      icon={Activity}
      label={t("label")}
      value={
        <span className="flex items-center gap-1.5">
          <StatusDot status={shown} />
          {value}
        </span>
      }
      sub={
        failed ? (
          <p>{t("unread")}</p>
        ) : (
          <>
            {startedAt > 0 && live === "running" && (
              <p>{t("up", { time: f.since(startedAt * 1000) })}</p>
            )}
            <p className={startedAt > 0 && live === "running" ? "mt-1" : ""}>
              {restarts === 0
                ? t("noRestarts")
                : t("restarted", { count: restarts })}
            </p>
          </>
        )
      }
    />
  );
}
