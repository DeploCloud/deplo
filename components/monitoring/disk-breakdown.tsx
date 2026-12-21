"use client";

import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { AppLogo } from "@/components/shared/project-logo";
import { DB_LOGOS } from "@/components/storage/db-engines";
import { useKeptQuery } from "@/components/monitoring/tab-memory";
import { MetricHeadline } from "@/components/monitoring/metric-panel";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { Spinner } from "@/components/ui/spinner";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { Bone } from "@/components/ui/skeleton";
import { ChevronRight, Clock } from "lucide-react";
import {
  diskSlices,
  type DiskSlice,
  type DiskWorkloadRow,
} from "@/components/monitoring/disk-slices";
import type { DatabaseType } from "@/lib/types/database";
import { cn } from "@/lib/utils";
import { DocsLink } from "@/components/ui/docs-link";
import { useFormats } from "@/lib/i18n/format";

const QUERY = /* GraphQL */ `
  query MonitoringDiskUsage($serverId: ID!) {
    serverDiskUsage(serverId: $serverId) {
      cleanableBytes
      measuredAt
      refreshing
      workloads {
        id
        kind
        name
        logo
        logoTone
        engine
        href
        bytes
      }
    }
  }
`;

type Usage = {
  workloads: DiskWorkloadRow[];
  cleanableBytes: number | null;
  measuredAt: string;
  refreshing: boolean;
};

const POLL_MS = 60_000;
const REFRESH_POLL_MS = 6_000;
type DiskWords = ReturnType<typeof useTranslations<"monitoring.disk">>;
// Until the first answer, rows in the shape most servers answer with: three apps, the rest, a cleanup, system, free.
const BONES: DiskWorkloadRow[] = [
  "web-frontend",
  "postgres",
  "worker",
  "x",
].map((name) => ({
  id: `bone-${name}`,
  kind: "app",
  name,
  logo: null,
  logoTone: null,
  engine: null,
  href: null,
  bytes: 1,
}));

// What takes the disk, as a ring: the apps, what a cleanup frees, the system and what is left.
export function DiskBreakdown({
  serverId,
  used,
  total,
  pct,
}: {
  serverId: string;
  used: number;
  total: number;
  pct: number;
}) {
  const t = useTranslations("monitoring.disk");
  const f = useFormats();
  const data = useKeptQuery<{ serverDiskUsage: Usage | null }>(
    QUERY,
    { serverId },
    (a) => (a?.serverDiskUsage?.refreshing ? REFRESH_POLL_MS : POLL_MS),
  )?.serverDiskUsage;
  // Until the first answer the ring shows only used and free: the split is unknown, not all system.
  const loading = data === undefined;
  const slices = diskSlices({
    t,
    workloads: data?.workloads ?? [],
    cleanable: data?.cleanableBytes ?? null,
    used,
    total,
  });

  return (
    <div className="space-y-3">
      <AnimatedHeight scroll={false}>
        <div className="flex flex-col items-center gap-x-12 gap-y-6 py-2 md:flex-row">
          <div className="flex shrink-0 flex-col items-center gap-4">
            <Ring slices={slices} total={total} pct={pct} />
            <MetricHeadline
              headline={[f.size(used), t("ofTotal", { total: f.size(total) })]}
            >
              <MeasuredMark data={data} />
            </MetricHeadline>
          </div>
          <div className="w-full min-w-0 flex-1 divide-y divide-border">
            {(loading
              ? diskSlices({ t, workloads: BONES, cleanable: 1, used, total })
              : slices
            ).map((s) => (
              <Row
                key={s.key}
                slice={s}
                total={total}
                loading={loading && s.kind !== "free"}
                href={
                  loading
                    ? null
                    : s.kind === "others"
                      ? `/settings/servers/${serverId}?tab=apps&sort=memory`
                      : s.workload?.href
                }
              />
            ))}
          </div>
        </div>
      </AnimatedHeight>
      {data === null && (
        <p className="text-xs text-muted-foreground">{t("unknown")}</p>
      )}
    </div>
  );
}

// When the numbers were measured, on hover; it turns while a newer one runs. Absolute, so the line stays centered.
function MeasuredMark({ data }: { data: Usage | null | undefined }) {
  const t = useTranslations("monitoring.disk");
  if (data === null) return null;
  const busy = data === undefined || data.refreshing;
  const tip =
    data === undefined
      ? t("measuring")
      : data.refreshing
        ? `${measuredLine(t, data.measuredAt)} ${t("measuringAgain")}`
        : measuredLine(t, data.measuredAt);
  return (
    <SimpleTooltip content={tip}>
      <span
        tabIndex={0}
        role="img"
        aria-label={tip}
        className="absolute ms-2 mt-[3px] inline-flex text-muted-foreground"
      >
        {busy ? (
          <Spinner className="size-3.5" />
        ) : (
          <Clock aria-hidden className="size-3.5" />
        )}
      </span>
    </SimpleTooltip>
  );
}

function measuredLine(t: DiskWords, at: string): string {
  const min = Math.round((Date.now() - Date.parse(at)) / 60_000);
  return min < 1 ? t("measuredNow") : t("measuredAgo", { min });
}

const R = 96;
const STROKE = 26;
const GAP = 2.5;

function Ring({
  slices,
  total,
  pct,
}: {
  slices: DiskSlice[];
  total: number;
  pct: number;
}) {
  const t = useTranslations("monitoring.disk");
  const c = 2 * Math.PI * R;
  const lens = slices.map((s) => (total > 0 ? (s.bytes / total) * c : 0));
  const starts = lens.map((_, i) =>
    lens.slice(0, i).reduce((a, b) => a + b, 0),
  );
  return (
    <div className="relative size-60 shrink-0">
      <svg viewBox="0 0 240 240" className="size-full" aria-hidden>
        {slices.map((s, i) => {
          const len = lens[i];
          const offset = starts[i];
          if (len <= 0) return null;
          return (
            <circle
              key={s.key}
              cx="120"
              cy="120"
              r={R}
              fill="none"
              stroke={s.color}
              strokeWidth={STROKE}
              strokeDasharray={`${Math.max(0.8, len - GAP)} ${c}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 120 120)"
            />
          );
        })}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <p className="text-[34px] leading-none font-semibold tracking-tight tabular-nums">
            {Math.round(pct)}%
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground">{t("used")}</p>
        </div>
      </div>
    </div>
  );
}

function Row({
  slice: s,
  total,
  href,
  loading,
}: {
  slice: DiskSlice;
  total: number;
  href?: string | null;
  loading: boolean;
}) {
  const t = useTranslations("monitoring.disk");
  const f = useFormats();
  const sub =
    s.kind === "cleanable" ? (
      <>
        {t("cleanableSub")} <DocsLink topic="servers.cleanup" />
      </>
    ) : s.kind === "system" ? (
      t("systemSub")
    ) : null;
  const w = s.workload;
  const share = total > 0 ? (s.bytes / total) * 100 : 0;
  const name = (
    <span className="block truncate text-sm" title={s.label}>
      <Bone loading={loading && (!!w || s.kind === "others")}>{s.label}</Bone>
    </span>
  );
  return (
    <div className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto_3.25rem] items-center gap-4 py-1.5">
      <span className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden
          className={cn(
            "size-2.5 shrink-0 rounded-[3px]",
            s.kind === "free" && "ring-1 ring-border ring-inset",
            loading && "bg-muted",
          )}
          style={{ background: loading ? undefined : s.color }}
        />
        {w && (
          <Bone box loading={loading}>
            <AppLogo
              logo={
                w.logo ??
                (w.engine ? (DB_LOGOS[w.engine as DatabaseType] ?? null) : null)
              }
              tone={w.logoTone as "dark" | "light" | null}
              size={20}
            />
          </Bone>
        )}
        <span className="min-w-0">
          {href ? (
            <Link
              href={href}
              className={cn(
                "flex max-w-full items-center gap-1",
                s.kind === "others" ? "group" : "hover:underline",
              )}
            >
              {name}
              {s.kind === "others" && (
                <ChevronRight
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                />
              )}
            </Link>
          ) : (
            name
          )}
          {sub && (
            <span className="block truncate text-xs text-muted-foreground">
              {sub}
            </span>
          )}
        </span>
      </span>
      <span className="text-right text-sm tabular-nums">
        <Bone loading={loading}>{loading ? "00.0 GB" : f.size(s.bytes)}</Bone>
      </span>
      <span className="text-right text-xs text-muted-foreground tabular-nums">
        <Bone loading={loading}>
          {loading ? "00" : share > 0 && share < 1 ? "<1" : Math.round(share)}%
        </Bone>
      </span>
    </div>
  );
}
