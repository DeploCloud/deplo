import "server-only";

import { instanceProfile } from "../hosting/profile";
import { and, asc, eq, isNull, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import {
  teams as teamsTable,
  users as usersTable,
} from "../../db/schema/control-plane/identity";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { isDeploHostServer } from "../../deploy/domains";
import {
  MOVE_PROTOCOL,
  type MoveHello,
  type MoveServerSummary,
  type SourceMoveState,
} from "../../deplo-move/protocol";
import { schemaTag } from "../../deplo-move/schema-tag";
import { connectAgent } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { HEALTH_HELLO_TIMEOUT_MS } from "../../infra/agent-client/deadlines";
import { nowIso } from "../../ids";
import { instanceFingerprint } from "../../migration/deplo/instance";
import { publicBaseUrl } from "../../public-url";
import type { Server } from "../../types/server";
import { DEPLO_VERSION } from "../../version";
import { listAllServers } from "../servers/roster";
import { cancelSourceMove } from "./source";
import {
  auth,
  requireCopying,
  requireLive,
  type MoveCaller,
} from "./source-auth";
import { resumeAllPauses } from "./source-pauses";
import { recordForEveryTeam } from "./source-row";
import { activityText } from "../../i18n/activity-text";

async function probeAgent(
  serverId: string,
): Promise<{ version: string } | null> {
  let conn: AgentConnection | null = null;
  try {
    conn = await connectAgent(serverId);
    const hello = await conn.hello(HEALTH_HELLO_TIMEOUT_MS);
    return { version: hello.agentVersion };
  } catch {
    return null;
  } finally {
    conn?.close();
  }
}

export async function moveHello(caller: MoveCaller): Promise<MoveHello> {
  const row = await auth(caller);
  requireLive(row);
  const db = getDb();
  const [teams, users, apps, databases, servers] = await Promise.all([
    db.$count(teamsTable),
    db.$count(usersTable),
    db.$count(appsTable),
    db.$count(databasesTable),
    db.$count(serversTable),
  ]);
  return {
    protocol: MOVE_PROTOCOL,
    version: DEPLO_VERSION,
    schema: schemaTag(),
    profile: await instanceProfile(),
    instance: instanceFingerprint(),
    panelUrl: publicBaseUrl(),
    state: row.state as SourceMoveState,
    counts: { teams, users, apps, databases, servers },
    servers: await serverSummaries(),
    dedicatedIpTeams: await dedicatedIpTeams(),
  };
}

async function dedicatedIpTeams(): Promise<string[]> {
  const rows = await getDb()
    .selectDistinct({ id: teamsTable.id, name: teamsTable.name })
    .from(ipAssignments)
    .innerJoin(teamsTable, eq(teamsTable.id, ipAssignments.teamId))
    .where(isNull(ipAssignments.releasedAt))
    .orderBy(asc(teamsTable.name));
  return rows.map((r) => r.name);
}

async function countByServer(
  table: typeof appsTable | typeof databasesTable,
): Promise<Map<string, number>> {
  const rows = await getDb()
    .select({ serverId: table.serverId, n: sql<number>`count(*)::int` })
    .from(table)
    .groupBy(table.serverId);
  return new Map(rows.map((r) => [r.serverId, Number(r.n)]));
}

function roleOf(s: Server): MoveServerSummary["role"] {
  if (s.importOnly) return "import";
  if (s.storageOnly) return "storage";
  if (s.buildOnly) return "build";
  return "workloads";
}

async function databaseHostsByServer(): Promise<
  Map<string, NonNullable<MoveServerSummary["databaseHosts"]>>
> {
  const rows = await getDb()
    .select({
      id: databasesTable.id,
      name: databasesTable.name,
      host: databasesTable.host,
      serverId: databasesTable.serverId,
    })
    .from(databasesTable)
    .orderBy(databasesTable.id);
  const out = new Map<string, { id: string; name: string; host: string }[]>();
  for (const { serverId, ...db } of rows)
    out.set(serverId, [...(out.get(serverId) ?? []), db]);
  return out;
}

async function serverSummaries(): Promise<MoveServerSummary[]> {
  const [all, apps, databases, hosts] = await Promise.all([
    listAllServers(),
    countByServer(appsTable),
    countByServer(databasesTable),
    databaseHostsByServer(),
  ]);
  return Promise.all(
    all.map(async (s) => {
      const enrolled = Boolean(s.agent?.certFingerprint);
      const probe = enrolled ? await probeAgent(s.id) : null;
      return {
        id: s.id,
        name: s.name,
        address: s.ip || s.host,
        role: roleOf(s),
        isPanelHost: isDeploHostServer(s),
        enrolled,
        reachable: probe !== null,
        agentVersion: probe?.version || s.agent?.version || null,
        apps: apps.get(s.id) ?? 0,
        databases: databases.get(s.id) ?? 0,
        databaseHosts: hosts.get(s.id) ?? [],
      };
    }),
  );
}

let dumper: (() => AsyncIterable<string>) | null = null;

export function __setDumperForTest(fn?: () => AsyncIterable<string>): void {
  dumper = fn ?? null;
}

async function* dumpLines(): AsyncIterable<string> {
  if (dumper) {
    yield* dumper();
    return;
  }
  const { dumpInstance } = await import("./dump");
  yield* dumpInstance();
}

// One repeatable-read snapshot of a Deplo that keeps running: nothing here pauses for it.
export async function moveDump(
  caller: MoveCaller,
): Promise<AsyncIterable<string>> {
  const row = await auth(caller);
  requireLive(row);
  const [started] = await getDb()
    .update(deploMoves)
    .set({ state: "copying", updatedAt: nowIso() })
    .where(and(eq(deploMoves.id, row.id), eq(deploMoves.state, "bound")))
    .returning({ id: deploMoves.id });
  if (started)
    await recordForEveryTeam(
      activityText("move.copying", { peer: row.peerUrl ?? "none" }),
      row.startedBy,
    );
  return dumpLines();
}

export async function moveFinish(
  caller: MoveCaller,
): Promise<{ state: SourceMoveState }> {
  const row = await auth(caller);
  // Idempotent: a finish whose answer was lost is asked again.
  if (row.state === "done") return { state: "done" };
  requireCopying(row);
  await resumeAllPauses(row.id);
  const now = nowIso();
  const [done] = await getDb()
    .update(deploMoves)
    .set({ state: "done", finishedAt: now, updatedAt: now })
    .where(and(eq(deploMoves.id, row.id), eq(deploMoves.state, "copying")))
    .returning({ id: deploMoves.id });
  if (done)
    await recordForEveryTeam(
      activityText("move.copied", { peer: row.peerUrl ?? "none" }),
      row.startedBy,
    );
  return { state: "done" };
}

export async function moveCancel(caller: MoveCaller): Promise<{ ok: true }> {
  const row = await auth(caller);
  requireLive(row);
  await cancelSourceMove(row, row.startedBy);
  return { ok: true };
}
