"use client";

import { useTranslations } from "next-intl";
import { StatusBadge, StatusDot } from "@/components/shared/status-badge";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { useLiveDatabaseStatus } from "@/components/storage/database-live-status";
import {
  useDatabaseRuntime,
  type DatabaseRuntimeView,
} from "@/components/storage/use-database-runtime";
import {
  databaseDisplayStatus,
  type DatabaseDisplayStatus,
} from "@/lib/databases/display-status";
import type { DatabaseStatus } from "@/lib/types/database";

function useDisplayStatus(
  fallback: DatabaseStatus,
  id: string,
  pollMs?: number,
): { status: DatabaseDisplayStatus; detail: string | null } {
  const t = useTranslations("databases.status");
  const status = useLiveDatabaseStatus(fallback);
  const { runtime, failed } = useDatabaseRuntime(id, {
    enabled: !!id && status === "running",
    pollMs,
  });
  return {
    status: databaseDisplayStatus(status, runtime),
    detail: failed ? t("unread") : detailFor(runtime, t),
  };
}

type StatusWords = ReturnType<typeof useTranslations<"databases.status">>;

function detailFor(
  runtime: DatabaseRuntimeView | null,
  t: StatusWords,
): string | null {
  if (runtime?.unreachable) return t("unreachable");
  if (!runtime) return null;
  if (runtime.restarting > 0) {
    const restarts = Math.max(
      ...runtime.containers.map((c) => c.restartCount),
      0,
    );
    return restarts > 0
      ? t("crashingCount", { count: restarts })
      : t("crashing");
  }
  if (runtime.total === 0) return t("missing");
  if (runtime.running === 0) return t("notRunning");
  if (runtime.unhealthy > 0) return t("unhealthy");
  return null;
}

export function DatabaseStatusBadge({
  id,
  status,
  pollMs,
}: {
  id: string;
  status: DatabaseStatus;
  pollMs?: number;
}) {
  const { status: shown, detail } = useDisplayStatus(status, id, pollMs);
  const badge = <StatusBadge status={shown} />;
  return detail ? (
    <SimpleTooltip content={detail}>
      <span className="inline-flex">{badge}</span>
    </SimpleTooltip>
  ) : (
    badge
  );
}

export function DatabaseStatusDot({
  id,
  status,
  pollMs,
}: {
  id: string;
  status: DatabaseStatus;
  pollMs?: number;
}) {
  const { status: shown, detail } = useDisplayStatus(status, id, pollMs);
  const dot = <StatusDot status={shown} />;
  return detail ? (
    <SimpleTooltip content={detail}>
      <span className="inline-flex">{dot}</span>
    </SimpleTooltip>
  ) : (
    dot
  );
}
