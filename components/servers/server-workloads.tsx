"use client";

import * as React from "react";
import { CircleDot, Shapes, Users } from "lucide-react";
import { useTranslations } from "next-intl";

import Link from "@/components/ui/link";
import { EmptyState } from "@/components/shared/empty-state";
import { Bone } from "@/components/ui/skeleton";
import { ListToolbar } from "@/components/shared/list-toolbar";
import { AppLogo } from "@/components/shared/project-logo";
import { TeamAvatar } from "@/components/shared/user-avatar";
import { StatusIndicator } from "@/components/apps/app-status-dot/status-renderer";
import { DB_LOGOS, DB_NAMES } from "@/components/storage/db-engines";
import { useUrlFacets } from "@/components/shared/filter-facet";
import { usePoll } from "@/components/shared/use-poll";
import { countBy, teamFacetOptions } from "@/components/shared/facet-filtering";
import {
  SortableHead,
  sortFromParam,
  useTableSort,
} from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { gqlAction } from "@/lib/graphql-client";
import {
  filterWorkloads,
  KIND_OPTIONS,
  STATUS_OPTIONS,
  statusGroup,
} from "@/components/servers/workload-filter";
import { cn } from "@/lib/utils";
import type { DatabaseType } from "@/lib/types/database";
import type {
  ServerWorkload,
  WorkloadContainer,
} from "@/lib/data/servers/workloads";
import { WorkloadsEmptyArt, WorkloadsErrorArt } from "@/components/art/team";
import { useFormats } from "@/lib/i18n/format";
import { useSearchParams } from "@/lib/nav";
import { ExpandChevron } from "@/components/motion/expand-chevron";

const WORKLOADS = /* GraphQL */ `
  query ServerWorkloads($id: ID!) {
    serverWorkloads(id: $id) {
      id
      kind
      name
      logo
      logoTone
      engine
      teamName
      teamSlug
      teamAvatarUrl
      href
      project
      environment
      status
      cpu
      memUsed
      restarts
      containers {
        name
        state
        health
        cpu
        memUsed
        restartCount
      }
    }
  }
`;

const POLL_MS = 5_000;
const FACETS = ["team", "status", "type"] as const;

// Hidden below md so a phone keeps name, status and team.
const WIDE = "hidden md:table-cell";

const WORKLOAD_SORT = {
  name: (w: ServerWorkload) => w.name,
  type: (w: ServerWorkload) => w.kind,
  team: (w: ServerWorkload) => w.teamName,
  project: (w: ServerWorkload) =>
    [w.project, w.environment].filter(Boolean).join(" / ") || null,
  status: (w: ServerWorkload) => w.status,
  cpu: (w: ServerWorkload) => w.cpu,
  memory: (w: ServerWorkload) => w.memUsed,
  restarts: (w: ServerWorkload) => w.restarts,
};

export function ServerWorkloads({
  serverId,
  initial,
}: {
  serverId: string;
  initial?: ServerWorkload[];
}) {
  const t = useTranslations("servers.workloads");
  const [rows, setRows] = React.useState(initial ?? null);
  const [error, setError] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  const [picked, setPicked] = useUrlFacets(FACETS);
  // A link naming a column, like the disk ring's, opens with its biggest first.
  const asked = useSearchParams().get("sort");
  const [open, setOpen] = React.useState<Set<string>>(() => new Set());

  usePoll(
    async (signal) => {
      const res = await gqlAction<{ serverWorkloads: ServerWorkload[] }>(
        WORKLOADS,
        { id: serverId },
        undefined,
        { signal },
      );
      if (signal.aborted) return;
      if (res.ok && res.data) {
        setRows(res.data.serverWorkloads);
        setError(null);
      } else if (!res.ok) {
        setError(res.error);
      }
    },
    POLL_MS,
    { key: serverId },
  );

  const sorted = useTableSort(
    filterWorkloads(rows ?? PLACEHOLDER_WORKLOADS, {
      query,
      statuses: picked.status,
      kinds: picked.type,
      teams: picked.team,
    }),
    WORKLOAD_SORT,
    sortFromParam(asked, WORKLOAD_SORT),
  );

  if (rows === null && error)
    return (
      <div role="alert">
        <EmptyState
          graphic={<WorkloadsErrorArt />}
          title={t("loadFailed")}
          description={error}
        />
      </div>
    );

  // Until the first answer, the real toolbar and table over placeholder rows.
  const loading = rows === null;
  const list = rows ?? PLACEHOLDER_WORKLOADS;

  if (list.length === 0)
    return (
      <EmptyState
        graphic={<WorkloadsEmptyArt />}
        title={t("emptyTitle")}
        description={t("emptyDescription")}
      />
    );

  const shown = sorted.rows;
  const teams = teamFacetOptions(
    list.map((w) => [
      { slug: w.teamSlug, name: w.teamName, avatarUrl: w.teamAvatarUrl },
    ]),
  );

  function toggle(id: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return (
    <div
      className="space-y-3"
      inert={loading || undefined}
      aria-busy={loading || undefined}
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <ListToolbar
        query={query}
        onQuery={setQuery}
        placeholder={t("search")}
        facets={[
          {
            id: "team",
            label: t("facets.team"),
            icon: Users,
            options: teams.options,
            counts: teams.counts,
            values: picked.team,
            onChange: (v) => setPicked("team", v),
            searchable: true,
          },
          {
            id: "status",
            label: t("facets.status"),
            icon: CircleDot,
            options: STATUS_OPTIONS.map((value) => ({
              value,
              label: t(`statuses.${value}`),
            })),
            counts: countBy(list, (w) => statusGroup(w) ?? ""),
            values: picked.status,
            onChange: (v) => setPicked("status", v),
          },
          {
            id: "type",
            label: t("facets.type"),
            icon: Shapes,
            options: KIND_OPTIONS.map((value) => ({
              value,
              label: t(`kinds.${value}`),
            })),
            counts: countBy(list, (w) => w.kind),
            values: picked.type,
            onChange: (v) => setPicked("type", v),
          },
        ]}
      />

      <div className="overflow-x-auto rounded-xl border border-border">
        <Table className="table-fixed whitespace-nowrap">
          <TableHeader>
            <TableRow>
              <TableHead className="w-8" />
              <SortableHead
                column="name"
                sort={sorted.sort}
                onSort={sorted.toggle}
              >
                {t("columns.name")}
              </SortableHead>
              <SortableHead
                column="type"
                sort={sorted.sort}
                onSort={sorted.toggle}
                className="hidden w-28 sm:table-cell"
              >
                {t("columns.type")}
              </SortableHead>
              <SortableHead
                column="team"
                sort={sorted.sort}
                onSort={sorted.toggle}
                className="hidden sm:table-cell"
              >
                {t("columns.team")}
              </SortableHead>
              <SortableHead
                column="project"
                sort={sorted.sort}
                onSort={sorted.toggle}
                className={WIDE}
              >
                {t("columns.project")}
              </SortableHead>
              <SortableHead
                column="status"
                sort={sorted.sort}
                onSort={sorted.toggle}
                className="w-32"
              >
                {t("columns.status")}
              </SortableHead>
              <SortableHead
                column="cpu"
                sort={sorted.sort}
                onSort={sorted.toggle}
                align="right"
                className={cn(WIDE, "w-16")}
              >
                {t("columns.cpu")}
              </SortableHead>
              <SortableHead
                column="memory"
                sort={sorted.sort}
                onSort={sorted.toggle}
                align="right"
                className={cn(WIDE, "w-20")}
              >
                {t("columns.memory")}
              </SortableHead>
              <SortableHead
                column="restarts"
                sort={sorted.sort}
                onSort={sorted.toggle}
                align="right"
                className={cn(WIDE, "w-20")}
              >
                {t("columns.restarts")}
              </SortableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className="py-8 text-center text-muted-foreground"
                >
                  {t("noMatch")}
                </TableCell>
              </TableRow>
            )}
            {shown.map((w) => (
              <WorkloadRows
                key={w.id}
                workload={w}
                open={open.has(w.id)}
                onToggle={() => toggle(w.id)}
                loading={loading}
              />
            ))}
          </TableBody>
        </Table>
        {loading && (
          <span role="status" className="sr-only">
            {t("loading")}
          </span>
        )}
      </div>
    </div>
  );
}

function WorkloadRows({
  workload: w,
  open,
  onToggle,
  loading = false,
}: {
  workload: ServerWorkload;
  open: boolean;
  onToggle: () => void;
  loading?: boolean;
}) {
  const t = useTranslations("servers.workloads");
  const engine = w.engine as DatabaseType | null;
  const logo = w.logo ?? (engine ? DB_LOGOS[engine] : null);
  const name = (
    <span className="flex items-center gap-2.5">
      <Bone box loading={loading} className="shrink-0">
        <AppLogo logo={logo ?? null} tone={w.logoTone} size={24} />
      </Bone>
      <Bone box loading={loading} className="min-w-0">
        <WorkloadText className="font-medium">{w.name}</WorkloadText>
      </Bone>
    </span>
  );
  return (
    <>
      <TableRow>
        <TableCell className="pr-0">
          {w.containers.length > 0 && (
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={open}
              aria-label={open ? t("hideContainers") : t("showContainers")}
              className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-surface-strong hover:text-foreground"
            >
              <ExpandChevron open={open} className="size-4" />
            </button>
          )}
        </TableCell>
        <TableCell>
          {w.href ? (
            <Link href={w.href} className="hover:underline">
              {name}
            </Link>
          ) : (
            name
          )}
        </TableCell>
        <TableCell className="hidden text-muted-foreground sm:table-cell">
          <Bone loading={loading}>
            {engine ? (DB_NAMES[engine] ?? engine) : t("app")}
          </Bone>
        </TableCell>
        <TableCell className="hidden sm:table-cell">
          <span className="flex items-center gap-2">
            <Bone box loading={loading} className="shrink-0 rounded-full">
              <TeamAvatar
                name={w.teamName}
                avatarUrl={w.teamAvatarUrl}
                size="xs"
              />
            </Bone>
            <Bone box loading={loading} className="min-w-0">
              <WorkloadText>{w.teamName}</WorkloadText>
            </Bone>
          </span>
        </TableCell>
        <TableCell className={cn(WIDE, "text-muted-foreground")}>
          <Bone box loading={loading} className="min-w-0">
            <WorkloadText>
              {[w.project, w.environment].filter(Boolean).join(" / ") || "-"}
            </WorkloadText>
          </Bone>
        </TableCell>
        <TableCell>
          <Bone box loading={loading}>
            <StatusIndicator status={w.status} detail={null} badge />
          </Bone>
        </TableCell>
        <Usage cpu={w.cpu} memUsed={w.memUsed} loading={loading} />
        <TableCell
          className={cn(
            WIDE,
            "text-right tabular-nums",
            w.restarts > 0 ? "text-warning" : "text-muted-foreground",
          )}
        >
          <Bone loading={loading}>{w.restarts}</Bone>
        </TableCell>
      </TableRow>
      {open && w.containers.map((c) => <ContainerRow key={c.name} c={c} />)}
    </>
  );
}

function ContainerRow({ c }: { c: WorkloadContainer }) {
  const t = useTranslations("servers.workloads.containerStates");
  const word = (s: string) => (t.has(s as "running") ? t(s as "running") : s);
  return (
    <TableRow className="bg-surface hover:bg-surface">
      <TableCell />
      <TableCell className="pl-11 font-mono text-xs">
        <WorkloadText>{c.name}</WorkloadText>
      </TableCell>
      <TableCell className="hidden sm:table-cell" />
      <TableCell className="hidden sm:table-cell" />
      <TableCell className={WIDE} />
      <TableCell className="text-xs whitespace-nowrap text-muted-foreground">
        {word(c.state)}
        {c.health && ` · ${word(c.health)}`}
      </TableCell>
      <Usage
        cpu={c.state === "running" ? c.cpu : null}
        memUsed={c.state === "running" ? c.memUsed : null}
      />
      <TableCell
        className={cn(
          WIDE,
          "text-right tabular-nums",
          c.restartCount > 0 ? "text-warning" : "text-muted-foreground",
        )}
      >
        {c.restartCount}
      </TableCell>
    </TableRow>
  );
}

function Usage({
  cpu,
  memUsed,
  loading = false,
}: {
  cpu: number | null;
  memUsed: number | null;
  loading?: boolean;
}) {
  const f = useFormats();
  return (
    <>
      <TableCell
        className={cn(WIDE, "text-right whitespace-nowrap tabular-nums")}
      >
        <Bone loading={loading}>
          {cpu == null ? "-" : `${f.fixed(cpu, 1)}%`}
        </Bone>
      </TableCell>
      <TableCell
        className={cn(WIDE, "text-right whitespace-nowrap tabular-nums")}
      >
        <Bone loading={loading}>
          {memUsed == null ? "-" : f.bytes(memUsed)}
        </Bone>
      </TableCell>
    </>
  );
}

function WorkloadText({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  return (
    <span
      title={children}
      className={cn("block max-w-xs min-w-0 truncate", className)}
    >
      {children}
    </span>
  );
}

const PLACEHOLDER_WORKLOADS: ServerWorkload[] = [
  "app-name",
  "another-app",
  "database-name",
  "web",
  "api-server",
].map((name, i) => ({
  id: `loading-${i}`,
  kind: "app",
  name,
  logo: null,
  logoTone: null,
  engine: null,
  teamName: "Team",
  teamSlug: "team",
  teamAvatarUrl: null,
  href: null,
  project: null,
  environment: null,
  status: "active",
  cpu: null,
  memUsed: null,
  netRx: null,
  netTx: null,
  restarts: 0,
  containers: [],
}));
