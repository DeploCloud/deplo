import "server-only";

import {
  hasCapability,
  requireActiveTeamId,
  requireCapability,
} from "../membership";
import { userError } from "../i18n/user-error";
import { loadDatabaseForTeam } from "./databases/rows";
import { connectAgent, readAgent } from "../infra/agent-client/connect";
import type {
  AgentConnection,
  AgentConsoleInstance,
} from "../infra/agent-client/connection";
import { AgentUnreachableError } from "../infra/agent-client/errors";
import { LOGS_TIMERANGE_CAPABILITY } from "../infra/agent-client/hello-capabilities";
import { serverSupports } from "../infra/agent-client/preflight";
import { logMaxDays } from "./instance-settings/settings-store";
import { effectiveDatabaseImage } from "../deploy/database-compose";
import { isDockerLevelStderr } from "../infra/docker";
import { sweepStale } from "../stale-sweep";
import {
  loadOverviewDatabaseStates,
  type OverviewDatabaseState,
} from "./console/overview-app-states";
import type {
  AppRuntime,
  ConsoleInfo,
  ConsoleInstance,
  LogsInfo,
  RuntimeContainer,
} from "./console";
import type { Database } from "../types/database";

const RUNTIME_TTL_MS = 3_000;
const runtimeCache = new Map<string, { at: number; value: AppRuntime }>();

export async function getDatabaseRuntime(
  id: string,
): Promise<AppRuntime | null> {
  const teamId = await requireActiveTeamId();
  const db = await loadDatabaseForTeam(id, teamId);
  if (!db) return null;

  const hit = runtimeCache.get(db.id);
  if (hit && Date.now() - hit.at < RUNTIME_TTL_MS) return hit.value;

  const value = await probeRuntime(db);
  runtimeCache.set(db.id, { at: Date.now(), value });
  sweepStale(runtimeCache, (e) => e.at, RUNTIME_TTL_MS);
  return value;
}

export async function getOverviewDatabaseStates(
  requestedIds: string[],
): Promise<OverviewDatabaseState[]> {
  return loadOverviewDatabaseStates(requestedIds, async (id) => {
    try {
      return (await getDatabaseRuntime(id)) ?? unknownDatabaseRuntime();
    } catch {
      return unknownDatabaseRuntime();
    }
  });
}

async function probeRuntime(db: Database): Promise<AppRuntime> {
  let conn: AgentConnection;
  try {
    conn = await readAgent(db.serverId);
  } catch {
    return unknownDatabaseRuntime();
  }
  try {
    const instances = await conn.listInstances(db.id, db.host, "");
    const containers: RuntimeContainer[] = instances.map((i) => ({
      name: i.name,
      service: i.service,
      state: i.state,
      health: i.health,
      restartCount: i.restartCount,
      startedAtUnix: i.startedAtUnix,
      running: i.running,
      exposed: i.exposed,
    }));
    const present = new Set(containers.map((c) => c.service));
    const missing = [db.host].filter((s) => !present.has(s));

    return {
      total: containers.length,
      running: containers.filter((c) => c.running).length,
      restarting: containers.filter((c) => c.state === "restarting").length,
      unhealthy: containers.filter((c) => c.running && c.health === "unhealthy")
        .length,
      missing,
      containers,
      unreachable: false,
    };
  } catch (e) {
    if (e instanceof AgentUnreachableError) return unknownDatabaseRuntime();
    throw e;
  } finally {
    conn.close();
  }
}

function unknownDatabaseRuntime(): AppRuntime {
  return {
    total: 0,
    running: 0,
    restarting: 0,
    unhealthy: 0,
    missing: [],
    containers: [],
    unreachable: true,
  };
}

async function listDatabaseInstances(db: Database): Promise<ConsoleInstance[]> {
  const conn = await readAgent(db.serverId);
  try {
    const instances: AgentConsoleInstance[] = await conn.listInstances(
      db.id,
      db.host,
      "",
    );
    return instances;
  } finally {
    conn.close();
  }
}

function displayFallback(db: Database): ConsoleInstance {
  return {
    name: db.host,
    service: db.host,
    image: effectiveDatabaseImage(db),
    running: false,
    exposed: false,
    user: "root",
    workdir: "/",
    openStdin: false,
    tty: false,
    state: "",
    health: "",
    restartCount: 0,
    startedAtUnix: 0,
  };
}

async function listForDisplay(db: Database): Promise<{
  instances: ConsoleInstance[];
  real: boolean;
  unreachable: boolean;
}> {
  try {
    const instances = await listDatabaseInstances(db);
    return instances.length
      ? { instances, real: true, unreachable: false }
      : { instances: [displayFallback(db)], real: false, unreachable: false };
  } catch (e) {
    if (e instanceof AgentUnreachableError)
      return {
        instances: [displayFallback(db)],
        real: false,
        unreachable: true,
      };
    throw e;
  }
}

export async function getDatabaseConsoleInfo(
  id: string,
): Promise<ConsoleInfo | null> {
  const teamId = await requireActiveTeamId();
  const db = await loadDatabaseForTeam(id, teamId);
  if (!db) return null;
  const { instances } = await listForDisplay(db);
  const def = instances[0];
  return {
    containerName: def.name,
    image: def.image,
    running: instances.some((i) => i.running),
    instances,
  };
}

export async function getDatabaseLogsInfo(
  id: string,
): Promise<LogsInfo | null> {
  const teamId = await requireActiveTeamId();
  const db = await loadDatabaseForTeam(id, teamId);
  if (!db) return null;
  if (!(await hasCapability("view_logs"))) return null;
  const [found, supportsTimeline, maxDays] = await Promise.all([
    listForDisplay(db),
    serverSupports(db.serverId, LOGS_TIMERANGE_CAPABILITY),
    logMaxDays(),
  ]);
  return {
    running: found.instances.some((i) => i.running),
    streamable: found.real,
    unreachable: found.unreachable,
    instances: found.instances,
    supportsTimeline,
    logMaxDays: maxDays,
  };
}

export async function getDatabaseShellLabel(id: string): Promise<string> {
  const teamId = await requireActiveTeamId();
  const db = await loadDatabaseForTeam(id, teamId);
  if (!db) throw userError("databases.notFound");
  const { instances } = await listForDisplay(db);
  const pick = instances.find((i) => i.running);
  if (!pick) return "raw exec (no shell)";
  const conn = await connectAgent(db.serverId);
  try {
    return await conn.shellLabel(db.id, pick.name, pick.image);
  } catch (e) {
    if (e instanceof AgentUnreachableError) return "raw exec (no shell)";
    throw e;
  } finally {
    conn.close();
  }
}

export async function resolveDatabaseAttachTarget(
  id: string,
  target?: string,
): Promise<
  | { ok: true; instance: ConsoleInstance; serverId: string }
  | {
      ok: false;
      reason:
        "not-found" | "no-instance" | "stopped" | "unreachable" | "forbidden";
    }
> {
  const teamId = await requireActiveTeamId();
  const db = await loadDatabaseForTeam(id, teamId);
  if (!db) return { ok: false, reason: "not-found" };
  if (!(await hasCapability("open_database_console")))
    return { ok: false, reason: "forbidden" };

  let instances: ConsoleInstance[];
  try {
    instances = await listDatabaseInstances(db);
  } catch (e) {
    if (e instanceof AgentUnreachableError)
      return { ok: false, reason: "unreachable" };
    throw e;
  }
  const pick = target
    ? instances.find((i) => i.name === target)
    : (instances.find((i) => i.running) ?? instances[0]);
  if (!pick) return { ok: false, reason: "no-instance" };
  if (!pick.running) return { ok: false, reason: "stopped" };
  return { ok: true, instance: pick, serverId: db.serverId };
}

export async function resolveDatabaseLogsTarget(
  id: string,
  target?: string,
): Promise<
  | { ok: true; instance: ConsoleInstance; serverId: string }
  | {
      ok: false;
      reason: "not-found" | "no-instance" | "unreachable" | "forbidden";
    }
> {
  const teamId = await requireActiveTeamId();
  const db = await loadDatabaseForTeam(id, teamId);
  if (!db) return { ok: false, reason: "not-found" };
  if (!(await hasCapability("view_logs")))
    return { ok: false, reason: "forbidden" };

  let instances: ConsoleInstance[];
  try {
    instances = await listDatabaseInstances(db);
  } catch (e) {
    if (e instanceof AgentUnreachableError)
      return { ok: false, reason: "unreachable" };
    throw e;
  }
  const pick = target ? instances.find((i) => i.name === target) : instances[0];
  if (!pick) return { ok: false, reason: "no-instance" };
  return { ok: true, instance: pick, serverId: db.serverId };
}

export async function execInDatabase(
  id: string,
  rawCommand: string,
): Promise<{ output: string; detach?: boolean }> {
  const { teamId } = await requireCapability("open_database_console");
  const db = await loadDatabaseForTeam(id, teamId);
  if (!db) return { output: "Error: database not found" };

  const command = rawCommand.trim();
  if (!command) return { output: "" };
  if (command === "exit" || command === "logout")
    return { output: "session closed", detach: true };
  if (command === "clear") return { output: "\f" };

  try {
    const instances = await listDatabaseInstances(db);
    const pick = instances.find((i) => i.running) ?? instances[0];
    if (!pick)
      return { output: "! no container on the host - redeploy the database" };

    const conn = await connectAgent(db.serverId);
    let res;
    try {
      res = await conn.exec(db.id, pick.name, command, pick.image);
    } finally {
      conn.close();
    }

    if (isDockerLevelStderr(res.stderr)) {
      const reason =
        res.stderr.trim() || `docker exec failed (exit ${res.code})`;
      return { output: `! ${reason}` };
    }
    const body = [res.stdout, res.stderr]
      .filter(Boolean)
      .join("\n")
      .replace(/\n+$/, "");
    if (res.code !== 0) {
      const hint = `[exit ${res.code}]`;
      return { output: body ? `${body}\n${hint}` : hint };
    }
    return { output: body };
  } catch (e) {
    if (e instanceof AgentUnreachableError) {
      return { output: `! Server unreachable: ${e.message}` };
    }
    return {
      output: `! ${e instanceof Error ? e.message : "command failed"}`,
    };
  }
}
