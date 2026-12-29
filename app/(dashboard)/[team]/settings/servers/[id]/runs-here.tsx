"use client";

import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Bone } from "@/components/ui/skeleton";
import { AppLogo } from "@/components/shared/project-logo";
import { StatusDot } from "@/components/shared/status-badge";
import { DB_NAMES } from "@/components/storage/db-engines";
import { cn } from "@/lib/utils";
import type { DatabaseType } from "@/lib/types/database";
import type { ServerWorkload } from "@/lib/data/servers/workloads";
import { useFormats } from "@/lib/i18n/format";

function kindLabel(
  t: ReturnType<typeof useTranslations<"servers.overview">>,
  w: ServerWorkload,
) {
  if (w.kind === "app") return t("kindApp");
  return DB_NAMES[w.engine as DatabaseType] ?? t("kindDatabase");
}

/** Running first, heaviest first: what a look at a busy server is for. */
function busiest(workloads: ServerWorkload[]) {
  return [...workloads]
    .sort(
      (a, b) =>
        Number(b.status === "active") - Number(a.status === "active") ||
        (b.memUsed ?? 0) - (a.memUsed ?? 0),
    )
    .slice(0, 5);
}

export function RunsHere({
  workloads,
  onSeeAll,
  loading,
}: {
  workloads: ServerWorkload[];
  onSeeAll: () => void;
  loading: boolean;
}) {
  const apps = workloads.filter((w) => w.kind === "app").length;
  const databases = workloads.length - apps;
  const teams = new Set(workloads.map((w) => w.teamSlug)).size;
  const t = useTranslations("servers.overview");

  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 pb-3">
        <div className="min-w-0">
          <CardTitle className="text-base">{t("runsHere")}</CardTitle>
          <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
            <Bone loading={loading}>
              {workloads.length === 0
                ? t("nothingYet")
                : t("summary", { apps, databases, teams })}
            </Bone>
          </p>
        </div>
        {workloads.length > 0 && (
          <Button variant="ghost" size="sm" onClick={onSeeAll}>
            {t("seeAll")}
            <ArrowRight className="size-4" />
          </Button>
        )}
      </CardHeader>
      {loading ? (
        <div className="flex-1 divide-y divide-border border-t border-border">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 px-6 py-3">
              <Bone box className="size-5 rounded-md">
                <span />
              </Bone>
              <div className="min-w-0 flex-1">
                <Bone>workload-name</Bone>
                <div className="mt-1 text-xs">
                  <Bone>Team · App</Bone>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : workloads.length === 0 ? (
        <p className="flex flex-1 items-center justify-center border-t border-border p-6 text-center text-sm text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <div className="flex-1 divide-y divide-border border-t border-border">
          {busiest(workloads).map((w) => (
            <WorkloadRow key={w.id} w={w} />
          ))}
        </div>
      )}
    </Card>
  );
}

function WorkloadRow({ w }: { w: ServerWorkload }) {
  const t = useTranslations("servers.overview");
  const f = useFormats();
  const body = (
    <>
      <AppLogo logo={w.logo} tone={w.logoTone} size={20} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{w.name}</div>
        <div className="mt-1 truncate text-xs text-muted-foreground">
          {w.teamName} · {kindLabel(t, w)}
        </div>
      </div>
      <span className="w-14 text-right text-xs text-muted-foreground tabular-nums max-sm:hidden">
        {w.cpu == null ? "-" : `${f.fixed(w.cpu, 1)}%`}
      </span>
      <span className="w-20 text-right text-xs text-muted-foreground tabular-nums">
        {w.memUsed == null ? "-" : f.bytes(w.memUsed)}
      </span>
      <StatusDot status={w.status as never} />
    </>
  );
  const row = "flex items-center gap-3 px-6 py-3";
  return w.href ? (
    <Link href={w.href} className={cn(row, "hover:bg-surface")}>
      {body}
    </Link>
  ) : (
    <div className={row}>{body}</div>
  );
}
