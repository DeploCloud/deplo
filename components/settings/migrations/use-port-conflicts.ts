"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { gqlAction } from "@/lib/graphql-client";
import type { PortConflict } from "@/components/settings/migrations/migration-tree/port-conflict-row";
import {
  type Placement,
  type Plan,
  type PortCheck,
  type ServerChoice,
} from "./types";
import { databasesWithPorts, SUGGEST_PORT } from "./review-step";

const PORTS_IN_USE = /* GraphQL */ `
  query HostPortsInUse($serverId: ID!, $ports: [Int!]!) {
    hostPortsInUse(serverId: $serverId, ports: $ports) {
      checked
      inUse
      reason
    }
  }
`;

export function usePortConflicts({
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
