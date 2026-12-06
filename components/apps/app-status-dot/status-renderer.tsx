"use client";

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

type StatusRuntime = AppRuntimeView | OverviewRuntimeView;

export function detailFor(runtime: StatusRuntime | null): string | null {
  if (runtime?.unreachable)
    return "The server this app runs on is not answering Deplo, so the app counts as offline. The Servers page shows why.";
  if (!runtime) return null;

  if (runtime.restarting > 0) {
    const restarts = maxRestartCount(runtime);
    const times = restarts > 0 ? ` It has restarted ${restarts} times.` : "";
    return `Docker keeps restarting this container: it starts, dies, and starts again.${times} The Logs tab shows why.`;
  }
  if (runtime.total === 0)
    return "This app is deployed, but it has no container on its server at all.";
  if (runtime.running === 0)
    return "This app is deployed, but no container is running on the host. The Logs tab shows its last output.";
  if (runtime.unhealthy > 0) {
    const sick = unhealthyContainerNames(runtime);
    return `Everything is running, but ${sick.join(", ") || "a container"} is failing its healthcheck - up, but not working.`;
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
  const labels = { active: "Online", ...(label ? { [status]: label } : {}) };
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
  const word = statusLabel(status, labels);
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
  return (
    <StatusIndicator
      status={displayStatus(status, runtime, neverDeployed, restartsPaused)}
      detail={
        restartsPaused && status === "active"
          ? "Deplo restarted this app several times and it still does not answer, so it stopped restarting it. The app is still running. The Logs tab shows why."
          : detailFor(runtime)
      }
      badge={false}
    />
  );
}
