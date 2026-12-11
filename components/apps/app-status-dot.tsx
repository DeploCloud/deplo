"use client";

import { useTranslations } from "next-intl";

import {
  useLiveApp,
  useLiveStatus,
  useNeverDeployed,
  useRestartsPaused,
} from "@/components/apps/app-live-status";
import { useAppRuntime } from "@/components/apps/use-app-runtime";
import { displayStatus, type DisplayStatus } from "@/lib/apps/display-status";
import type { AppStatus } from "@/lib/types/app";
import { detailFor, StatusIndicator } from "./app-status-dot/status-renderer";

function useDisplayStatus(fallback: AppStatus): {
  status: DisplayStatus;
  detail: string | null;
} {
  const t = useTranslations("shared.appStatus");
  const live = useLiveApp();
  const status = useLiveStatus(fallback);
  const neverDeployed = useNeverDeployed();
  const restartsPaused = useRestartsPaused();
  const appId = live?.id ?? "";
  const read = useAppRuntime(appId, {
    enabled: !!appId && status === "active",
  });
  // Read while the App was stopped, it would show a fresh start as down.
  const runtime = read.current ? read.runtime : null;
  if (status === "restoring")
    return {
      status,
      detail: t("restoring"),
    };
  return {
    status: displayStatus(status, runtime, neverDeployed, restartsPaused),
    detail: read.failed ? t("unread") : detailFor(runtime, t),
  };
}

export function AppStatusDot({ status }: { status: AppStatus }) {
  const { status: shown, detail } = useDisplayStatus(status);
  return <StatusIndicator status={shown} detail={detail} badge={false} />;
}
