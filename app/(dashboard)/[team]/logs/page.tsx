import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { withLogoSrc } from "@/lib/apps/logo-src";
import { withTeam } from "@/lib/team-path";
import { cookies } from "next/headers";
import { listApps } from "@/lib/data/apps/listing";
import { screenshotCapturedAt } from "@/lib/data/deployments/screenshot";
import { listDatabases } from "@/lib/data/databases/rows";
import { listProjects } from "@/lib/data/projects/read";
import { listAllEnvironmentsForTeam } from "@/lib/data/environments";
import { listFolders } from "@/lib/data/folders";
import { getLogsInfo } from "@/lib/data/console";
import { getDatabaseLogsInfo } from "@/lib/data/databases/console";
import { hasCapability, reachesWholeTeam } from "@/lib/membership";
import { LiveLogs } from "@/components/apps/live-logs";
import { DatabaseLogs } from "@/components/storage/database-logs";
import {
  AppLiveStatusProvider,
  type LiveApp,
} from "@/components/apps/app-live-status";
import { DatabaseLiveStatusProvider } from "@/components/storage/database-live-status";
import { LogChooser, LogTargetPicker } from "@/components/logs/log-targets";
import {
  LOG_TARGET_COOKIE,
  appTargetKey,
  buildLogTree,
  databaseTargetKey,
  logTargetHref,
  resolveLogTarget,
  type LogTarget,
} from "@/components/logs/log-target";
import { DEFAULT_LOG_RANGE_DAYS } from "@/lib/types/deployment";

export async function generateMetadata() {
  const t = await getTranslations("monitoring.logs");
  return { title: t("title") };
}

export default async function LogsPage(props: PageProps<"/[team]/logs">) {
  const { team } = await props.params;
  const params = await props.searchParams;

  const [apps, databases, jar, projects, environments, folders] =
    await Promise.all([
      listApps().then((rows) => withLogoSrc("app", rows)),
      Promise.all([hasCapability("view_logs"), reachesWholeTeam()]).then(
        async ([canView, wide]) =>
          canView && wide ? withLogoSrc("database", await listDatabases()) : [],
      ),
      cookies(),
      listProjects(),
      listAllEnvironmentsForTeam(),
      listFolders(),
    ]);
  const readableApps = apps.filter((a) =>
    a.capabilities?.includes("view_logs"),
  );

  const targets: LogTarget[] = [
    ...readableApps.map((a) => ({
      key: appTargetKey(a.slug),
      kind: "app" as const,
      name: a.name,
      detail: a.slug,
      status: a.status,
      logo: a.logo,
      projectId: a.projectId ?? null,
      environmentId: a.environmentId ?? null,
      folderId: a.folderId ?? null,
    })),
    ...databases.map((d) => ({
      key: databaseTargetKey(d.id),
      kind: "database" as const,
      name: d.name,
      detail: d.type,
      status: d.status,
      logo: d.logo,
      type: d.type,
    })),
  ];

  const remembered = jar.get(LOG_TARGET_COOKIE)?.value;
  const target = resolveLogTarget(targets, {
    app: params.app,
    db: params.db,
    pick: params.pick,
    cookie: remembered,
  });

  const pick = Array.isArray(params.pick) ? params.pick[0] : params.pick;
  if (!target && !pick && targets.length === 1)
    redirect(withTeam(logTargetHref(targets[0]!.key), team));

  const t = await getTranslations("monitoring.logs");
  const rows = buildLogTree(targets, {
    projects,
    environments,
    folders,
    databases: t("databases"),
  });

  if (!target) return <LogChooser rows={rows} />;

  const askedFor = params.app ?? params.db;
  if (!askedFor) redirect(withTeam(logTargetHref(target.key), team));

  const picker = <LogTargetPicker rows={rows} value={target.key} />;

  if (target.kind === "database") {
    const db = databases.find((d) => d.id === target.key.slice("db:".length))!;
    const info = await getDatabaseLogsInfo(db.id);
    return (
      <DatabaseLiveStatusProvider
        key={target.key}
        initial={{
          id: db.id,
          name: db.name,
          status: db.status,
          restartLoopStoppedAt: db.restartLoopStoppedAt,
        }}
      >
        <DatabaseLogs
          id={db.id}
          status={db.status}
          instances={info?.instances ?? []}
          streamable={!!info?.streamable}
          supportsTimeline={!!info?.supportsTimeline}
          logMaxDays={info?.logMaxDays ?? DEFAULT_LOG_RANGE_DAYS}
          toolbar={picker}
        />
      </DatabaseLiveStatusProvider>
    );
  }

  const app = readableApps.find(
    (a) => a.slug === target.key.slice("app:".length),
  )!;
  const latest = app.latestDeployment;
  const [info, latestScreenshotAt] = await Promise.all([
    getLogsInfo(app.id),
    latest ? screenshotCapturedAt(latest.id) : null,
  ]);

  const initialLive: LiveApp = {
    id: app.id,
    slug: app.slug,
    status: app.status,
    productionUrl: app.productionUrl ?? null,
    restartLoopStoppedAt: app.restartLoopStoppedAt ?? null,
    restartsPausedAt: app.restartsPausedAt ?? null,
    latestDeploymentId: latest?.id ?? null,
    latestDeploymentStatus: latest?.status ?? null,
    latestScreenshotAt,
  };

  return (
    <AppLiveStatusProvider key={target.key} initial={initialLive}>
      <LiveLogs
        appId={app.id}
        initialInstances={info?.instances ?? []}
        initialStreamable={!!info?.streamable}
        initialUnreachable={!!info?.unreachable}
        initialSupportsTimeline={!!info?.supportsTimeline}
        initialLogMaxDays={info?.logMaxDays ?? DEFAULT_LOG_RANGE_DAYS}
        deploymentsHref={`/apps/${app.slug}/deployments`}
        toolbar={picker}
      />
    </AppLiveStatusProvider>
  );
}
