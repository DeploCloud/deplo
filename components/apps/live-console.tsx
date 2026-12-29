"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { gqlAction } from "@/lib/graphql-client";
import { EmptyState } from "@/components/shared/empty-state";
import { LoadFailed } from "@/components/shared/load-failed";
import { ConsoleEmpty, ConsolePane } from "@/components/console/console-pane";
import { ConsolePaneSkeleton } from "@/components/console/console-pane-skeleton";
import { useLiveRunning } from "@/components/apps/app-live-status";
import type { PaneTitle } from "@/components/shared/pane-title";
import type { ConsoleInstance } from "@/lib/data/console";
import {
  ConsoleConnectingArt,
  ConsoleNotRunningArt,
} from "@/components/art/apps";

type ConsoleInfo = {
  containerName: string;
  instances: ConsoleInstance[];
};

const CONSOLE_INFO_QUERY = /* GraphQL */ `
  query ConsoleInfo($appId: ID!) {
    consoleInfo(appId: $appId) {
      containerName
      running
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

type ConsoleInfoResponse = {
  consoleInfo: (ConsoleInfo & { running: boolean }) | null;
};

export function LiveConsole({
  appId,
  title,
  initialInfo,
  initialRunning,
}: {
  appId: string;
  title: PaneTitle;
  initialInfo: ConsoleInfo | null;
  initialRunning: boolean;
}) {
  const t = useTranslations("app.console");
  const running = useLiveRunning(initialRunning);
  const [info, setInfo] = React.useState<ConsoleInfo | null>(
    initialRunning ? initialInfo : null,
  );
  const [failed, setFailed] = React.useState<{ error?: string } | null>(null);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    if (!running) return;
    let cancelled = false;
    void gqlAction<ConsoleInfoResponse>(CONSOLE_INFO_QUERY, { appId }).then(
      (res) => {
        if (cancelled) return;
        if (!res.ok) return setFailed({ error: res.error });
        const ci = res.data?.consoleInfo;
        setInfo(
          ci?.running
            ? {
                containerName: ci.containerName,
                instances: ci.instances,
              }
            : null,
        );
        setFailed(ci?.running ? null : {});
      },
    );
    return () => {
      cancelled = true;
    };
  }, [running, appId, attempt]);

  const probeShell = React.useCallback(
    async (containerName: string) => {
      const res = await gqlAction(
        `query($input: ShellLabelInput!){ shellLabel(input: $input) }`,
        { input: { appId, containerName } },
        (d: { shellLabel: string | null }) => ({ shell: d.shellLabel }),
      );
      return res.ok ? (res.data?.shell ?? null) : null;
    },
    [appId],
  );

  if (running && info && info.instances.length > 0) {
    return (
      <ConsolePane
        id={appId}
        title={title}
        instances={info.instances}
        initialName={info.containerName}
        probeShell={probeShell}
      />
    );
  }

  return (
    <ConsoleEmpty title={title}>
      {!running || info ? (
        <NotRunning />
      ) : failed ? (
        <LoadFailed
          error={failed.error ?? t("failedDescription")}
          onRetry={() => {
            setFailed(null);
            setAttempt((n) => n + 1);
          }}
        />
      ) : (
        <EmptyState
          graphic={<ConsoleConnectingArt />}
          title={t("connectingTitle")}
          description={t("connectingDescription")}
        />
      )}
    </ConsoleEmpty>
  );
}

function NotRunning() {
  const t = useTranslations("app.console");
  return (
    <EmptyState
      graphic={<ConsoleNotRunningArt />}
      title={t("notRunningTitle")}
      docs="console.overview"
      description={t("notRunningDescription")}
    />
  );
}

// A stopped App's console is known before the page loads: it opens on the same empty state.
// Wrapped like the page wraps LiveConsole.
export function LiveConsoleSkeleton({ slug }: { slug: string }) {
  const running = useLiveRunning(true);
  const t = useTranslations("overview.appCard");
  const title = {
    label: t("nameLabel"),
    href: `/apps/${slug}`,
    settingsHref: `/apps/${slug}/settings/advanced`,
  };
  return (
    <div aria-busy className="flex min-h-0 flex-1 flex-col">
      {running ? (
        <ConsolePaneSkeleton title={title} />
      ) : (
        <ConsoleEmpty loading title={title}>
          <NotRunning />
        </ConsoleEmpty>
      )}
    </div>
  );
}
