"use client";

import * as React from "react";
import { ArrowRight, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { gqlAction } from "@/lib/graphql-client";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { AdvancedSection } from "@/components/apps/wizard/advanced-section";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { TeamAvatar } from "@/components/shared/user-avatar";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { EmptyState } from "@/components/shared/empty-state";
import { MigrationTree } from "./migration-tree/migration-tree";
import type { PortConflict } from "./migration-tree/port-conflict-row";
import { StepShell } from "./step-shell";
import { TargetSelect } from "./target-select";
import { TeamImagePicker } from "./team-image-picker";
import type { TeamTarget } from "./queue";
import { useSourceCopy, type SourceKind, stepDocs } from "./sources";
import {
  emptyPicked,
  importableOf,
  type Placement,
  type Plan,
  type PortCheck,
  type ServerChoice,
  type TargetTeam,
} from "./types";
import {
  NoServerToDeployArt,
  NothingToBringArt,
} from "@/components/art/settings";
import { Spinner } from "@/components/ui/spinner";

const PORTS_IN_USE = /* GraphQL */ `
  query HostPortsInUse($serverId: ID!, $ports: [Int!]!) {
    hostPortsInUse(serverId: $serverId, ports: $ports) {
      checked
      inUse
      reason
    }
  }
`;

const SUGGEST_PORT = /* GraphQL */ `
  mutation GenerateAvailableDbPort($serverId: ID) {
    generateAvailableDbPort(serverId: $serverId)
  }
`;

function databasesWithPorts(plan: Plan) {
  return plan.projects
    .flatMap(importableOf)
    .filter((s) => s.targetKind === "database" && s.exposedPort != null);
}

function usePortConflicts({
  plan,
  placements,
  setPlacements,
  chosen,
  servers,
  enabled,
}: {
  plan: Plan;
  placements: Record<string, Placement>;
  setPlacements: React.Dispatch<
    React.SetStateAction<Record<string, Placement>>
  >;
  chosen: Set<string>;
  servers: ServerChoice[];
  enabled: boolean;
}) {
  const t = useTranslations("migrations.review");
  const [checks, setChecks] = React.useState<Record<string, PortCheck>>({});

  const dbs = React.useMemo(() => databasesWithPorts(plan), [plan]);

  const homeHost = React.useMemo(
    () => new Map(plan.servers.map((m) => [m.sourceId, m.deploServerId])),
    [plan],
  );

  const chosenPort = React.useCallback(
    (sourceId: string, sourcePort: number | null) => {
      const p = placements[sourceId]?.exposedPort;
      return p !== undefined ? p : sourcePort;
    },
    [placements],
  );

  const askKey = React.useMemo(() => {
    const byServer = new Map<string, Set<number>>();
    for (const s of dbs) {
      const serverId = placements[s.sourceId]?.serverId;
      if (!serverId) continue;
      const ports = byServer.get(serverId) ?? new Set<number>();
      if (s.exposedPort != null) ports.add(s.exposedPort);
      const now = chosenPort(s.sourceId, s.exposedPort);
      if (now != null) ports.add(now);
      byServer.set(serverId, ports);
    }
    return JSON.stringify(
      [...byServer].map(([id, ports]) => [
        id,
        [...ports].sort((a, b) => a - b),
      ]),
    );
  }, [dbs, placements, chosenPort]);

  React.useEffect(() => {
    if (!enabled || dbs.length === 0) return;
    const ask: [string, number[]][] = JSON.parse(askKey);
    if (ask.length === 0) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const answers = await Promise.all(
        ask.map(async ([serverId, ports]) => {
          const res = await gqlAction<{ hostPortsInUse: PortCheck }, PortCheck>(
            PORTS_IN_USE,
            { serverId, ports },
            (d) => d.hostPortsInUse,
          );
          const answer: PortCheck =
            res.ok && res.data
              ? res.data
              : {
                  checked: false,
                  inUse: [],
                  reason: res.ok ? null : res.error,
                };
          return [serverId, answer] as const;
        }),
      );
      if (cancelled) return;
      setChecks(Object.fromEntries(answers));
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [askKey, enabled, dbs.length]);

  const clashes = React.useCallback(
    (sourceId: string, sourceServerId: string, port: number | null) => {
      if (port == null) return false;
      const serverId = placements[sourceId]?.serverId;
      if (!serverId) return false;
      if (homeHost.get(sourceServerId) === serverId) return false;
      const check = checks[serverId];
      if (check?.checked && check.inUse.includes(port)) return true;
      return dbs.some(
        (o) =>
          o.sourceId !== sourceId &&
          placements[o.sourceId]?.serverId === serverId &&
          chosenPort(o.sourceId, o.exposedPort) === port &&
          o.sourceId < sourceId,
      );
    },
    [placements, homeHost, checks, dbs, chosenPort],
  );

  const conflicts = React.useMemo(() => {
    const out: Record<string, PortConflict> = {};
    for (const s of dbs) {
      if (!chosen.has(s.sourceId)) continue;
      if (s.exposedPort == null) continue;
      if (!clashes(s.sourceId, s.sourceServerId, s.exposedPort)) continue;
      const serverId = placements[s.sourceId]?.serverId;
      out[s.sourceId] = {
        takenPort: s.exposedPort,
        serverName:
          servers.find((v) => v.id === serverId)?.name ?? t("thatServer"),
        invalid: clashes(
          s.sourceId,
          s.sourceServerId,
          chosenPort(s.sourceId, s.exposedPort),
        ),
      };
    }
    return out;
  }, [dbs, chosen, clashes, placements, servers, chosenPort, t]);

  React.useEffect(() => {
    const open = dbs
      .filter(
        (s) =>
          conflicts[s.sourceId]?.invalid &&
          chosenPort(s.sourceId, s.exposedPort) === s.exposedPort,
      )
      .map((s) => s.sourceId);
    if (open.length === 0) return;
    let cancelled = false;
    void (async () => {
      const picked: [string, number][] = [];
      for (const id of open) {
        const serverId = placements[id]?.serverId;
        if (!serverId) continue;
        const res = await gqlAction<
          { generateAvailableDbPort: number },
          number
        >(SUGGEST_PORT, { serverId }, (d) => d.generateAvailableDbPort);
        if (
          res.ok &&
          res.data != null &&
          !picked.some(([, p]) => p === res.data)
        ) {
          picked.push([id, res.data]);
        }
      }
      if (cancelled || picked.length === 0) return;
      setPlacements((cur) => {
        const next = { ...cur };
        for (const [id, port] of picked)
          if (next[id]) next[id] = { ...next[id], exposedPort: port };
        return next;
      });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conflicts]);

  const unreachable = React.useMemo(
    () =>
      Object.entries(checks)
        .filter(([, c]) => !c.checked)
        .map(([id]) => servers.find((v) => v.id === id)?.name ?? id),
    [checks, servers],
  );

  const blocked = React.useMemo(
    () => Object.values(conflicts).some((c) => c.invalid),
    [conflicts],
  );

  return {
    conflicts,
    unreachable,
    blocked,
    count: dbs.filter((s) => chosen.has(s.sourceId)).length,
  };
}

export interface ReviewGroup {
  key: string;
  team: { name: string; avatarUrl: string | null };
  landsIn: { name: string; avatarUrl: string | null; isNew: boolean };
  target: TeamTarget;
  image: string | null;
  plan: Plan;
  servers: ServerChoice[];
  buildServers: ServerChoice[];
  rescanning?: boolean;
}

function mergedPlan(groups: ReviewGroup[]): Plan {
  return {
    ...groups[0].plan,
    projects: groups.flatMap((g) => g.plan.projects),
  };
}

function everyServer(groups: ReviewGroup[]): ServerChoice[] {
  const seen = new Map<string, ServerChoice>();
  for (const g of groups) for (const s of g.servers) seen.set(s.id, s);
  return [...seen.values()];
}

export function ReviewStep({
  kind,
  groups,
  chosen,
  setChosen,
  placements,
  setPlacements,
  canExposePorts,
  targetTeams,
  onRetarget,
  onSetImage,
  onBack,
  onStart,
  starting,
  liveCopy = false,
  setLiveCopy,
}: {
  kind: SourceKind | null;
  groups: ReviewGroup[];
  chosen: Set<string>;
  setChosen: (v: Set<string>) => void;
  placements: Record<string, Placement>;
  setPlacements: React.Dispatch<
    React.SetStateAction<Record<string, Placement>>
  >;
  canExposePorts: boolean;
  targetTeams: TargetTeam[];
  onRetarget: (key: string, target: TeamTarget) => void;
  onSetImage: (key: string, image: string | null) => void;
  onBack: () => void;
  onStart: () => void;
  starting: boolean;
  liveCopy?: boolean;
  setLiveCopy?: (v: boolean) => void;
}) {
  const t = useTranslations("migrations.review");
  const tc = useTranslations("common");
  const all = React.useMemo(() => mergedPlan(groups), [groups]);
  const servers = React.useMemo(() => everyServer(groups), [groups]);
  const ports = usePortConflicts({
    plan: all,
    placements,
    setPlacements,
    chosen,
    servers,
    enabled: canExposePorts,
  });
  const pickable = all.projects.flatMap((p) => importableOf(p));
  const chosenNames = pickable
    .filter((s) => chosen.has(s.sourceId))
    .map((s) => s.name);
  const alreadyHere = pickable
    .filter((s) => chosen.has(s.sourceId) && s.status === "exists")
    .map((s) => s.name)
    .join(", ");
  const panel = useSourceCopy(kind).mention;
  const picked = (g: ReviewGroup) =>
    g.plan.projects
      .flatMap((p) => importableOf(p))
      .some((s) => chosen.has(s.sourceId)) ||
    emptyPicked(g.plan, chosen).length > 0;
  const running = groups.filter(picked).length;
  const startLabel =
    running > 1 ? t("migrateTeams", { count: running }) : t("start");
  const startButton = (
    <Button
      onClick={alreadyHere ? undefined : onStart}
      disabled={
        starting || chosen.size === 0 || servers.length === 0 || ports.blocked
      }
    >
      {starting && <Spinner className="size-4" />}
      {startLabel}
    </Button>
  );

  return (
    <StepShell
      hero
      title={t("title")}
      docs={stepDocs(kind, "changes")}
      lead={t("lead")}
    >
      {!canExposePorts && ports.count > 0 && (
        <WarningNotice>{t("noPorts", { count: ports.count })}</WarningNotice>
      )}
      {ports.unreachable.length > 0 && (
        <WarningNotice>
          {t("portsUnchecked", { servers: ports.unreachable.join(", ") })}
        </WarningNotice>
      )}

      {servers.length === 0 ? (
        <EmptyState
          graphic={<NoServerToDeployArt />}
          title={t("noServerTitle")}
          description={t("noServerDescription")}
        />
      ) : all.projects.length === 0 ? (
        <EmptyState
          graphic={<NothingToBringArt />}
          title={t("nothingTitle")}
          description={t("nothingDescription", { panel })}
        />
      ) : (
        <fieldset disabled={starting} className="contents">
          <div className="space-y-4">
            {groups.map((g) => {
              return (
                <section
                  key={g.key}
                  className="space-y-3 rounded-xl border border-border bg-background p-3"
                >
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <TeamAvatar
                      name={g.team.name}
                      avatarUrl={g.team.avatarUrl}
                      size="sm"
                    />
                    <span className="max-w-56 truncate font-medium">
                      {g.team.name}
                    </span>
                    <span className="text-muted-foreground">
                      {t("onPanel", { panel })}
                    </span>
                    <ArrowRight className="size-3.5 text-muted-foreground" />
                    <span className="max-w-56 truncate font-medium">
                      {g.landsIn.name}
                    </span>
                    {g.target.kind === "new" && (
                      <TeamImagePicker
                        name={g.team.name}
                        image={g.image}
                        onChange={(image) => onSetImage(g.key, image)}
                        disabled={starting}
                      />
                    )}
                    <span className="ml-auto flex items-center gap-2">
                      {g.rescanning && (
                        <Spinner className="size-4 text-muted-foreground" />
                      )}
                      <TargetSelect
                        value={g.target}
                        teams={targetTeams}
                        sourceName={g.team.name}
                        disabled={starting || g.rescanning === true}
                        onChange={(target) => onRetarget(g.key, target)}
                      />
                    </span>
                  </div>
                  {!picked(g) && g.plan.projects.length > 0 && (
                    <p className="text-sm text-warning">{t("teamSkipped")}</p>
                  )}
                  {g.plan.projects.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {t("teamEmpty")}
                    </p>
                  ) : (
                    <MigrationTree
                      projects={g.plan.projects}
                      chosen={chosen}
                      onChange={setChosen}
                      servers={g.servers}
                      buildServers={g.buildServers}
                      placements={placements}
                      onPlacementsChange={setPlacements}
                      portConflicts={ports.conflicts}
                      showPorts={canExposePorts}
                    />
                  )}
                </section>
              );
            })}
          </div>
        </fieldset>
      )}

      {kind === "deplo" && setLiveCopy && (
        <AdvancedSection summary={liveCopy ? t("liveCopySummary") : undefined}>
          <label className="flex items-start justify-between gap-4">
            <span className="min-w-0 space-y-1">
              <span className="block text-sm font-medium">
                {t("liveCopy", { panel })}
              </span>
              <span className="block text-sm text-muted-foreground">
                {t("liveCopyHint")}
              </span>
            </span>
            <Switch
              checked={liveCopy}
              onCheckedChange={setLiveCopy}
              disabled={starting}
            />
          </label>
        </AdvancedSection>
      )}

      {chosenNames.length > 0 && !(kind === "deplo" && liveCopy) && (
        <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-wash-strong px-3 py-2 text-sm leading-relaxed">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
          <p className="min-w-0 text-muted-foreground">
            {t.rich("stopped", {
              count: chosenNames.length,
              panel,
              n: (c) => (
                <SimpleTooltip content={chosenNames.join(", ")}>
                  <span className="font-medium text-warning underline decoration-dotted underline-offset-4">
                    {c}
                  </span>
                </SimpleTooltip>
              ),
            })}
          </p>
        </div>
      )}

      {alreadyHere && (
        <WarningNotice>{t("replaced", { names: alreadyHere })}</WarningNotice>
      )}

      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack} disabled={starting}>
          {tc("back")}
        </Button>
        {alreadyHere ? (
          <ConfirmAction
            trigger={startButton}
            title={t("replaceTitle")}
            description={t("replaced", { names: alreadyHere })}
            confirmLabel={startLabel}
            onConfirm={async () => {
              onStart();
              return { ok: true as const };
            }}
          />
        ) : (
          startButton
        )}
      </div>
    </StepShell>
  );
}

function WarningNotice({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-wash-strong px-3 py-2 text-sm leading-relaxed text-warning">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 text-muted-foreground">{children}</span>
    </div>
  );
}
