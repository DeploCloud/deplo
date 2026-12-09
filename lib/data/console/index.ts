import "server-only";

import { and, eq } from "drizzle-orm";

import { getCurrentUser } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { nowIso } from "../../ids";
import { recordActivity } from "../activity";
import { destroyForApp } from "../../attach/session";
import { getServerById } from "../servers/roster";
import { requireActiveTeamId } from "../../membership";
import { userError } from "../../i18n/user-error";
import { hasAppCapability, requireAppCapability } from "../node-access";
import { loadTeamApp } from "../app-graph-load";
import { isDockerLevelStderr } from "../../infra/docker";
import { connectAgent } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { AgentUnreachableError } from "../../infra/agent-client/errors";
import { LOGS_TIMERANGE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { serverSupports } from "../../infra/agent-client/preflight";
import { logMaxDays } from "../instance-settings/settings-store";
import type { App } from "../../types/app";
import type { Server } from "../../types/server";
import {
  ALL_REPLICAS_PREFIX,
  replicaGroupOf,
  withReplicaGroups,
} from "./replicas";
import {
  containerName,
  listInstances,
  type ConsoleInstance,
} from "./instances";

export type { OverviewAppState, OverviewRuntime } from "./overview-app-states";
export {
  containerName,
  listInstances,
  type ConsoleInstance,
} from "./instances";
export {
  getAppRuntime,
  getOverviewAppStates,
  type AppRuntime,
  type RuntimeContainer,
} from "./runtime";

const CONSOLE_OFF_MESSAGE = "! the console is turned off for this app";

async function serverOf(p: App): Promise<Server | undefined> {
  return (await getServerById(p.serverId)) ?? undefined;
}

export interface AttachInfo {
  containerName: string;
  image: string;
  running: boolean;
  shell: string;
  instances: ConsoleInstance[];
}

export interface LogsInfo {
  running: boolean;
  streamable: boolean;
  unreachable: boolean;
  instances: ConsoleInstance[];
  supportsTimeline: boolean;
  logMaxDays: number;
}

function displayFallback(p: App): ConsoleInstance {
  return {
    name: containerName(p),
    service: p.slug,
    image: p.dockerImage ?? `deplo/${p.slug}:latest`,
    running: false,
    exposed: true,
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

async function listInstancesForDisplay(p: App): Promise<{
  instances: ConsoleInstance[];
  real: boolean;
  unreachable: boolean;
}> {
  try {
    const instances = await listInstances(p);
    return instances.length
      ? { instances, real: true, unreachable: false }
      : { instances: [displayFallback(p)], real: false, unreachable: false };
  } catch (e) {
    if (e instanceof AgentUnreachableError)
      return {
        instances: [displayFallback(p)],
        real: false,
        unreachable: true,
      };
    throw e;
  }
}

// A container the console can open: its own container name, the server it is on, and how the picker names it.
interface InstanceTarget {
  instance: ConsoleInstance;
  target: string;
  serverId: string;
}

async function listInstanceTargets(
  p: App,
): Promise<{ targets: InstanceTarget[] }> {
  return {
    targets: (await listInstances(p)).map((instance) => ({
      instance,
      target: instance.name,
      serverId: p.serverId,
    })),
  };
}

function pickTarget(
  targets: InstanceTarget[],
  target: string | undefined,
  fallback: "running" | "first",
): InstanceTarget | undefined {
  if (target) return targets.find((c) => c.target === target);
  return (
    (fallback === "running" && targets.find((c) => c.instance.running)) ||
    targets[0]
  );
}

async function consoleInstancesForDisplay(p: App): Promise<{
  instances: ConsoleInstance[];
}> {
  try {
    const { targets } = await listInstanceTargets(p);
    return {
      instances: targets.length
        ? targets.map((c) => ({ ...c.instance, name: c.target }))
        : [displayFallback(p)],
    };
  } catch (e) {
    if (e instanceof AgentUnreachableError)
      return { instances: [displayFallback(p)] };
    throw e;
  }
}

export async function getLogsInfo(appId: string): Promise<LogsInfo | null> {
  const teamId = await requireActiveTeamId();
  const p = await loadTeamApp(appId, teamId);
  if (!p) return null;
  if (!(await hasAppCapability(appId, "view_logs"))) return null;
  const [found, supportsTimeline, maxDays] = await Promise.all([
    listInstancesForDisplay(p).then((f) => ({
      ...f,
      instances: withReplicaGroups(f.instances, p.slug),
    })),
    serverSupports(p.serverId, LOGS_TIMERANGE_CAPABILITY),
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

export interface ConsoleInfo {
  containerName: string;
  image: string;
  running: boolean;
  instances: ConsoleInstance[];
}

export async function getConsoleInfo(
  appId: string,
): Promise<ConsoleInfo | null> {
  const teamId = await requireActiveTeamId();
  const p = await loadTeamApp(appId, teamId);
  if (!p) return null;
  await requireAppCapability(appId, "view");
  const { instances } = await consoleInstancesForDisplay(p);
  const def = instances[0];
  return {
    containerName: def.name,
    image: def.image,
    running: instances.some((i) => i.running),
    instances,
  };
}

export async function getShellLabel(
  appId: string,
  target?: string,
): Promise<string> {
  const teamId = await requireActiveTeamId();
  const p = await loadTeamApp(appId, teamId);
  if (!p) throw userError("apps.notFound");
  await requireAppCapability(appId, "view");
  let pick: InstanceTarget | undefined;
  try {
    pick = pickTarget(
      (await listInstanceTargets(p)).targets,
      target,
      "running",
    );
  } catch (e) {
    if (!(e instanceof AgentUnreachableError)) throw e;
  }
  if (!pick || !pick.instance.running) return "raw exec (no shell)";
  return probeShellLabel(p, pick);
}

export async function getAttachInfo(appId: string): Promise<AttachInfo | null> {
  const teamId = await requireActiveTeamId();
  const p = await loadTeamApp(appId, teamId);
  if (!p) return null;
  await requireAppCapability(appId, "view");
  const { instances } = await listInstancesForDisplay(p);
  const def = instances[0];
  const running = instances.some((i) => i.running);
  let shell = "raw exec (no shell)";
  if (running) {
    shell = await probeShellLabel(p, {
      instance: def,
      serverId: p.serverId,
    });
  }
  return {
    containerName: def.name,
    image: def.image,
    running,
    shell,
    instances,
  };
}

async function probeShellLabel(
  p: App,
  at: Pick<InstanceTarget, "instance" | "serverId">,
): Promise<string> {
  const conn = await connectAgent(at.serverId);
  try {
    return await conn.shellLabel(p.id, at.instance.name, at.instance.image);
  } catch (e) {
    if (e instanceof AgentUnreachableError) return "raw exec (no shell)";
    throw e;
  } finally {
    conn.close();
  }
}

export async function resolveAttachTarget(
  appId: string,
  target?: string,
): Promise<
  | { ok: true; instance: ConsoleInstance; server: Server | undefined }
  | {
      ok: false;
      reason:
        "not-found" | "no-instance" | "stopped" | "unreachable" | "forbidden";
    }
> {
  const teamId = await requireActiveTeamId();
  const p = await loadTeamApp(appId, teamId);
  if (!p) return { ok: false, reason: "not-found" };
  if (!(await hasAppCapability(appId, "open_app_console")))
    return { ok: false, reason: "forbidden" };
  await requireAppCapability(appId, "open_app_console");
  if (!p.consoleEnabled) return { ok: false, reason: "not-found" };

  let targets: InstanceTarget[];
  try {
    ({ targets } = await listInstanceTargets(p));
  } catch (e) {
    if (e instanceof AgentUnreachableError)
      return { ok: false, reason: "unreachable" };
    throw e;
  }
  const pick = pickTarget(targets, target, "running");
  if (!pick) return { ok: false, reason: "no-instance" };
  if (!pick.instance.running) return { ok: false, reason: "stopped" };
  return {
    ok: true,
    instance: pick.instance,
    server: (await getServerById(pick.serverId)) ?? undefined,
  };
}

type LogsTarget =
  | {
      ok: true;
      instance: ConsoleInstance;
      // Every copy to read when the target is a service with replicas; one entry otherwise.
      group: ConsoleInstance[];
      server: Server | undefined;
    }
  | {
      ok: false;
      reason: "not-found" | "no-instance" | "unreachable" | "forbidden";
    };

function logsGroup(
  instances: ConsoleInstance[],
  target?: string,
): ConsoleInstance[] | null {
  const all = target?.startsWith(ALL_REPLICAS_PREFIX)
    ? target.slice(ALL_REPLICAS_PREFIX.length)
    : null;
  const pick =
    all !== null
      ? instances.find((i) => i.service === all)
      : target
        ? (instances.find((i) => i.name === target) ??
          instances.find((i) => i.service === target))
        : instances[0];
  if (!pick) return null;
  // A named copy reads alone; the service, or the default, reads every copy.
  const exact = all === null && !!target && pick.name === target;
  return exact ? [pick] : replicaGroupOf(instances, pick);
}

export async function resolveLogsTarget(
  appId: string,
  target?: string,
): Promise<LogsTarget> {
  const teamId = await requireActiveTeamId();
  const p = await loadTeamApp(appId, teamId);
  if (!p) return { ok: false, reason: "not-found" };
  if (!(await hasAppCapability(appId, "view_logs")))
    return { ok: false, reason: "forbidden" };

  let instances: ConsoleInstance[];
  try {
    instances = await listInstances(p);
  } catch (e) {
    if (e instanceof AgentUnreachableError)
      return { ok: false, reason: "unreachable" };
    throw e;
  }
  const group = logsGroup(instances, target);
  if (!group) return { ok: false, reason: "no-instance" };
  return { ok: true, instance: group[0]!, group, server: await serverOf(p) };
}

export async function execInContainer(
  appId: string,
  rawCommand: string,
  target?: string,
): Promise<{ output: string; detach?: boolean }> {
  const { teamId } = await requireAppCapability(appId, "open_app_console");
  const p = await loadTeamApp(appId, teamId);
  if (!p) return { output: "Error: project not found" };
  if (!p.consoleEnabled) return { output: CONSOLE_OFF_MESSAGE, detach: true };

  const command = rawCommand.trim();
  if (!command) return { output: "" };
  if (command === "exit" || command === "logout")
    return { output: "session closed", detach: true };
  if (command === "clear") return { output: "\f" };

  try {
    const pick = pickTarget(
      (await listInstanceTargets(p)).targets,
      target,
      "first",
    );
    if (!pick) return { output: `! no such instance: ${target}` };

    const res = await execOnAgent(p, pick, command);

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

async function execOnAgent(
  p: App,
  at: InstanceTarget,
  command: string,
): Promise<{ stdout: string; stderr: string; code: number; rawMode: boolean }> {
  const conn: AgentConnection = await connectAgent(at.serverId);
  try {
    return await conn.exec(p.id, at.instance.name, command, at.instance.image);
  } finally {
    conn.close();
  }
}

export async function setConsoleEnabled(
  appId: string,
  enabled: boolean,
): Promise<void> {
  const { teamId } = await requireAppCapability(appId, "configure_apps");
  const rows = await getDb()
    .update(appsTable)
    .set({ consoleEnabled: enabled, updatedAt: nowIso() })
    .where(and(eq(appsTable.id, appId), eq(appsTable.teamId, teamId)))
    .returning({ name: appsTable.name });
  if (rows.length === 0) throw userError("apps.notFound");
  if (!enabled) destroyForApp(appId);
  const user = await getCurrentUser();
  await recordActivity(
    "app",
    `${enabled ? "Enabled" : "Disabled"} the console for ${rows[0].name}`,
    user?.name ?? "Deplo",
    appId,
  );
}
