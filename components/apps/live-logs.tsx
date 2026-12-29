"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { CircleAlert, Logs, Play, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { useRouter } from "@/lib/nav";
import { gql, gqlAction } from "@/lib/graphql-client";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { ContainerLogs } from "@/components/apps/container-logs";
import { useLiveApp } from "@/components/apps/app-live-status";
import { useAppReadOnly } from "@/components/apps/app-capabilities";
import {
  useAppRuntime,
  type AppRuntimeView,
} from "@/components/apps/use-app-runtime";
import type { LogNotice } from "@/components/logs/log-notice";
import { RESTART_LOOP_THRESHOLD } from "@/lib/monitoring/restart-loop";
import { PaneTitleLink, type PaneTitle } from "@/components/shared/pane-title";
import type { ConsoleInstance } from "@/lib/data/console";
import { useAction } from "@/lib/use-graphql";
import { LiveNoLogsArt } from "@/components/art/apps";

type NoticeWords = ReturnType<typeof useTranslations<"app.runtimeNotice">>;

const LOGS_INFO_QUERY = /* GraphQL */ `
  query LogsInfo($appId: ID!) {
    logsInfo(appId: $appId) {
      running
      streamable
      unreachable
      supportsTimeline
      logMaxDays
      instances {
        name
        service
        image
        running
        exposed
        user
        workdir
        openStdin
        tty
        replica
      }
    }
  }
`;

type LogsInfoResponse = {
  logsInfo: {
    running: boolean;
    streamable: boolean;
    unreachable: boolean;
    supportsTimeline: boolean;
    logMaxDays: number;
    instances: ConsoleInstance[];
  } | null;
};

export function LiveLogs({
  appId,
  title,
  initialInstances,
  initialStreamable,
  initialUnreachable,
  initialSupportsTimeline,
  initialLogMaxDays,
  deploymentsHref,
  toolbar,
  initialContainer,
}: {
  appId: string;
  title?: PaneTitle;
  initialInstances: ConsoleInstance[];
  initialStreamable: boolean;
  initialUnreachable: boolean;
  initialSupportsTimeline: boolean;
  initialLogMaxDays: number;
  deploymentsHref: string;
  toolbar?: React.ReactNode;
  initialContainer?: string;
}) {
  const t = useTranslations("app.liveLogs");
  const noticeWords = useTranslations("app.runtimeNotice");
  const live = useLiveApp();
  const [instances, setInstances] =
    React.useState<ConsoleInstance[]>(initialInstances);
  const [streamable, setStreamable] = React.useState(initialStreamable);
  const [unreachable, setUnreachable] = React.useState(initialUnreachable);
  const [supportsTimeline, setSupportsTimeline] = React.useState(
    initialSupportsTimeline,
  );
  const [logMaxDays, setLogMaxDays] = React.useState(initialLogMaxDays);

  const { runtime } = useAppRuntime(appId);

  const liveStatus = live?.status;
  React.useEffect(() => {
    let cancelled = false;
    gql<LogsInfoResponse>(LOGS_INFO_QUERY, { appId })
      .then((data) => {
        if (cancelled) return;
        const li = data.logsInfo;
        if (!li) return;
        setStreamable(li.streamable);
        setUnreachable(li.unreachable);
        setSupportsTimeline(li.supportsTimeline);
        setLogMaxDays(li.logMaxDays);
        if (li.instances.length) setInstances(li.instances);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [appId, liveStatus]);

  if (!streamable || instances.length === 0) {
    const depId = live?.latestDeploymentId ?? null;
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2">
          <Logs className="size-4 shrink-0 text-muted-foreground" />
          <PaneTitleLink title={title} />
          {toolbar}
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <EmptyState
            graphic={<LiveNoLogsArt />}
            className="border-0"
            title={t("emptyTitle")}
            docs="logs.overview"
            description={unreachable ? t("unreachable") : t("notOnServer")}
            action={
              depId ? (
                <Button asChild>
                  <Link href={`${deploymentsHref}/${depId}`}>
                    {t("buildLogs")}
                  </Link>
                </Button>
              ) : null
            }
          />
        </div>
      </div>
    );
  }

  return (
    <ContainerLogs
      appId={appId}
      instances={instances}
      runtime={runtime}
      notice={runtimeNotice(
        runtime,
        {
          stoppedAt: live?.restartLoopStoppedAt,
          action: <StartAfterLoopButton appId={appId} />,
        },
        noticeWords,
      )}
      title={title}
      toolbar={toolbar}
      supportsTimeline={supportsTimeline}
      logMaxDays={logMaxDays}
      initialContainer={initialContainer}
    />
  );
}

function StartAfterLoopButton({ appId }: { appId: string }) {
  const t = useTranslations("overview.appCard");
  const router = useRouter();
  const [pending, startAction] = useAction();
  const readOnly = useAppReadOnly();
  if (readOnly) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={pending}
      onClick={() =>
        startAction(async () => {
          const res = await gqlAction(
            /* GraphQL */ `
              mutation ($id: ID!) {
                startApp(id: $id) {
                  id
                }
              }
            `,
            { id: appId },
          );
          if (res.ok) {
            toast.success(t("started"));
            router.refresh();
          } else toast.error(res.error);
        })
      }
    >
      <Play className="size-4" />
      {t("start")}
    </Button>
  );
}

export function runtimeNotice(
  runtime: AppRuntimeView | null,
  guard: { stoppedAt?: string | null; action?: React.ReactNode } | undefined,
  t: NoticeWords,
): LogNotice | null {
  if (!runtime || runtime.unreachable || runtime.total === 0) return null;

  // Outranks every other notice: it is the most specific thing that happened.
  if (guard?.stoppedAt && runtime.running < runtime.total) {
    return {
      tone: "error",
      icon: RotateCw,
      short: t("loopShort"),
      title: t("loopTitle", { count: RESTART_LOOP_THRESHOLD }),
      body: t("loopBody", { count: RESTART_LOOP_THRESHOLD }),
      action: guard.action,
    };
  }

  if (runtime.missing.length > 0) {
    return {
      tone: "error",
      icon: CircleAlert,
      short: t("missingShort"),
      title: t("missingTitle", { names: runtime.missing.join(", ") }),
      body: t("missingBody"),
    };
  }
  if (runtime.restarting > 0) {
    const restarts = Math.max(
      ...runtime.containers.map((c) => c.restartCount),
      0,
    );
    return {
      tone: "warn",
      icon: RotateCw,
      turning: true,
      short:
        restarts > 0
          ? t("restartsShort", { count: restarts })
          : t("restartLoopShort"),
      title:
        restarts > 0
          ? t("crashingTitleCount", { count: restarts })
          : t("crashingTitle"),
      body: t("crashingBody"),
    };
  }
  if (runtime.unhealthy > 0) {
    return {
      tone: "warn",
      icon: CircleAlert,
      short: t("unhealthyShort"),
      title: t("unhealthyTitle"),
      body: t("unhealthyBody"),
    };
  }
  if (runtime.running === 0) {
    return {
      tone: "error",
      icon: CircleAlert,
      short: t("notRunningShort"),
      title: t("notRunningTitle"),
      body: t("notRunningBody"),
    };
  }
  if (runtime.running < runtime.total) {
    return {
      tone: "warn",
      icon: CircleAlert,
      short: t("partialShort", {
        running: runtime.running,
        total: runtime.total,
      }),
      title: t("partialTitle", {
        running: runtime.running,
        total: runtime.total,
      }),
      body: t("partialBody"),
    };
  }
  return null;
}
