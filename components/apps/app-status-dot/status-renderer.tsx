"use client";

import type { createTranslator } from "next-intl";
import { useTranslations } from "next-intl";
import {
  StatusBadge,
  StatusDot,
  statusLabel,
} from "@/components/shared/status-badge";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { displayStatus, type DisplayStatus } from "@/lib/apps/display-status";
import type { AppStatus } from "@/lib/types/app";
import type { AppRuntimeView } from "@/components/apps/use-app-runtime";
import type { OverviewRuntimeView } from "../apps-grid/overview-state";
import type { Messages } from "@/lib/i18n/catalog";

type StatusRuntime = AppRuntimeView | OverviewRuntimeView;

// shared.appStatus, from useTranslations or getTranslations.
export type AppStatusWords = ReturnType<
  typeof createTranslator<Messages, "shared.appStatus">
>;

export function detailFor(
  runtime: StatusRuntime | null,
  t: AppStatusWords,
): string | null {
  if (runtime?.unreachable) return t("unreachable");
  if (!runtime) return null;

  if (runtime.restarting > 0) {
    const restarts = maxRestartCount(runtime);
    return restarts > 0
      ? t("crashingCount", { count: restarts })
      : t("crashing");
  }
  if (runtime.total === 0) return t("nothingRunning");
  if (runtime.running === 0) return t("notRunning");
  if (runtime.unhealthy > 0) {
    const sick = unhealthyContainerNames(runtime);
    return t("unhealthy", { names: sick.join(", ") || t("aPartOfIt") });
  }
  return null;
}

function maxRestartCount(runtime: StatusRuntime): number {
  return "maxRestartCount" in runtime
    ? runtime.maxRestartCount
    : Math.max(...runtime.containers.map((c) => c.restartCount), 0);
}

function unhealthyContainerNames(runtime: StatusRuntime): string[] {
  return "unhealthyContainers" in runtime
    ? runtime.unhealthyContainers
    : runtime.containers
        .filter((c) => c.health === "unhealthy")
        .map((c) => c.service);
}

export function StatusIndicator({
  status,
  detail,
  badge,
  label,
}: {
  status: DisplayStatus;
  detail: string | null;
  badge: boolean;
  /** Replaces the status's own word: "Moving to eu-2 · 34 s", "Offline: no up-to-date copy". */
  label?: string | null;
}) {
  const t = useTranslations("shared.status");
  const labels = {
    active: t("online"),
    ...(label ? { [status]: label } : {}),
  };
  if (badge) {
    const chip = <StatusBadge status={status} labels={labels} />;
    return detail ? (
      <SimpleTooltip content={detail}>
        <span className="inline-flex">{chip}</span>
      </SimpleTooltip>
    ) : (
      chip
    );
  }
  const word = statusLabel(status, t, labels);
  return (
    <SimpleTooltip content={detail ? `${word} · ${detail}` : word}>
      <span role="img" aria-label={word} className="inline-flex">
        <StatusDot status={status} />
      </span>
    </SimpleTooltip>
  );
}

export function AppStatusIndicator({
  status,
  runtime,
  neverDeployed = false,
  restartsPaused = false,
}: {
  status: AppStatus;
  runtime: OverviewRuntimeView | null;
  neverDeployed?: boolean;
  restartsPaused?: boolean;
}) {
  const t = useTranslations("shared.appStatus");
  return (
    <StatusIndicator
      status={displayStatus(status, runtime, neverDeployed, restartsPaused)}
      detail={
        restartsPaused && status === "active"
          ? t("restartsPaused")
          : detailFor(runtime, t)
      }
      badge={false}
    />
  );
}
