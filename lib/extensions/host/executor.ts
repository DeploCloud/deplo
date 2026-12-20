import "server-only";

// The Executor: the only module of the SDK Host that reaches lib/data, always under a Decision's badge.
import { listActivity } from "../../data/activity";
import { getAppById, listApps } from "../../data/apps/listing";
import { summarizeOne } from "../../data/apps/summary";
import { listBackups } from "../../data/backups/schedules";
import {
  getAppMetrics,
  getDatabaseMetrics,
} from "../../data/container-metrics";
import { getDatabase, listDatabases } from "../../data/databases/rows";
import {
  runStorageCall,
  storageRefusal,
} from "../../data/extension-storage/calls";
import { listDomains } from "../../data/domains/crud";
import { listEnv } from "../../data/env";
import {
  createEnvironment,
  deleteEnvironment,
  listEnvironmentsForProject,
  renameEnvironment,
  setDefaultEnvironment,
  setEnvironmentBranch,
} from "../../data/environments";
import {
  createFolder,
  deleteFolder,
  moveFolder,
  renameFolder,
  setFolderColor,
} from "../../data/folders";
import {
  createProject,
  deleteProject,
  renameProject,
  setProjectColor,
} from "../../data/projects/lifecycle";
import { appLogsSnapshot } from "../../data/logs-snapshot";
import { listMembers } from "../../data/members/roster";
import { getServer, listServers } from "../../data/servers/roster";
import { getTeam } from "../../data/teams";
import type {
  Environment as V1Environment,
  Folder as V1Folder,
  Project as V1Project,
  StorageCall,
  WriteAction,
  WriteInput,
} from "@deplocloud/sdk/manifest";

import type { App } from "../../types/app";
import type { DatabaseDTO } from "../../data/databases/rows";
import type { Server } from "../../types/server";
import type { Environment, Folder, Project } from "../../types/team";
import type { ErrorCode } from "./protocol";
import {
  v1AppStatus,
  v1DatabaseStatus,
  v1DeploymentStatus,
  v1DomainStatus,
  type V1Activity,
  type V1App,
  type V1AppDetail,
  type V1Backup,
  type V1Database,
  type V1Domain,
  type V1EnvVar,
  type V1Logs,
  type V1Member,
  type V1Metrics,
  type V1Read,
  type V1Server,
  type V1Team,
} from "./v1";

/** An answer with a fixed code, raised by a read; its message is not part of the contract. */
export class V1Error extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const notFound = (what: string) => new V1Error("NOT_FOUND", `No such ${what}.`);

const app = (a: App): V1App => ({
  id: a.id,
  teamId: a.teamId,
  slug: a.slug,
  name: a.name,
  status: v1AppStatus(a.status),
  url: a.productionUrl,
  projectId: a.projectId ?? null,
  environmentId: a.environmentId ?? null,
  folderId: a.folderId ?? null,
  updatedAt: a.updatedAt,
});

const database = (d: DatabaseDTO): V1Database => ({
  id: d.id,
  teamId: d.teamId,
  name: d.name,
  engine: d.type,
  version: d.version,
  status: v1DatabaseStatus(d.status),
  environmentId: d.environmentId,
  createdAt: d.createdAt,
});

const server = (s: Server): V1Server => ({
  id: s.id,
  name: s.name,
  status: s.status,
  cpuCores: s.cpuCores,
  memoryMb: s.memoryMb,
  diskGb: s.diskGb,
  createdAt: s.createdAt,
});

const metrics = (
  m: Awaited<ReturnType<typeof getAppMetrics>>,
  what: string,
): V1Metrics => {
  if (!m) throw notFound(what);
  return {
    online: m.online,
    at: new Date(m.ts).toISOString(),
    cpuPercent: m.cpu,
    memoryBytes: m.memUsed,
    memoryLimitBytes: m.memLimit,
    memoryPercent: m.memPct,
    networkInBytes: m.netRx,
    networkOutBytes: m.netTx,
    containers: m.containers,
    running: m.running,
  };
};

// Activity pages by cursor inside Deplo: read pages of 200 until `want` rows are in.
async function activity(
  want: number,
  resourceIds: string[] | undefined,
): Promise<V1Activity[]> {
  const rows: Awaited<ReturnType<typeof listActivity>> = [];
  let cursor: { createdAt: string; seq: number } | undefined;
  while (rows.length < want) {
    const got = await listActivity(200, { resourceIds, cursor });
    rows.push(...got);
    if (got.length < 200) break;
    const last = got.at(-1)!;
    cursor = { createdAt: last.createdAt, seq: last.seq };
  }
  return rows.slice(0, want).map((a) => ({
    id: a.id,
    teamId: a.teamId,
    type: a.type,
    message: a.message,
    actor: a.actor,
    extension: a.actorExtension,
    appId: a.appId,
    databaseId: a.databaseId,
    createdAt: a.createdAt,
  }));
}

interface Input {
  appId?: string;
  databaseId?: string;
  serverId?: string;
  limit: number;
  offset: number;
  lines: number;
  container?: string;
}

// A list returns every row of its team; the SDK Host merges the teams and pages.
const READS: Record<V1Read, (i: Input, teamId: string) => Promise<unknown>> = {
  "apps.list": async () => (await listApps()).map(app),
  "apps.read": async ({ appId }): Promise<V1AppDetail> => {
    const found = await getAppById(appId!);
    if (!found) throw notFound("app");
    const s = await summarizeOne(found);
    const d = s.latestDeployment;
    return {
      ...app(s),
      latestDeployment: d && {
        id: d.id,
        status: v1DeploymentStatus(d.status),
        createdAt: d.createdAt,
        readyAt: d.readyAt,
      },
    };
  },
  "domains.read": async ({ appId }, teamId): Promise<V1Domain[]> =>
    (await listDomains(appId)).map((d) => ({
      id: d.id,
      teamId,
      appId: d.appId,
      name: d.name,
      status: v1DomainStatus(d.status),
      primary: d.primary,
      https: d.ssl,
      redirectTo: d.redirectTo,
      pathPrefix: d.pathPrefix ?? null,
      createdAt: d.createdAt,
    })),
  "apps.env.read": async ({ appId }): Promise<V1EnvVar[]> => {
    if (!(await getAppById(appId!))) throw notFound("app");
    return (await listEnv(appId!)).map((e) => ({
      key: e.key,
      value: e.masked ? null : e.value,
      secret: e.type === "secret",
    }));
  },
  "databases.list": async () => (await listDatabases()).map(database),
  "databases.read": async ({ databaseId }) => {
    const d = await getDatabase(databaseId!);
    if (!d) throw notFound("database");
    return database(d);
  },
  "backups.read": async ({ appId, databaseId }): Promise<V1Backup[]> =>
    (await listBackups())
      .filter(
        (b) =>
          (!appId || b.appId === appId) &&
          (!databaseId || b.databaseId === databaseId),
      )
      .map((b) => ({
        id: b.id,
        teamId: b.teamId,
        name: b.name,
        target: {
          kind: b.targetKind === "app" ? "app" : "database",
          id: b.targetKind === "app" ? b.appId : b.databaseId,
        },
        schedule: b.schedule,
        timezone: b.timezone,
        enabled: b.enabled,
        lastRunAt: b.lastRunAt,
        lastStatus: b.lastStatus === "canceled" ? "cancelled" : b.lastStatus,
        createdAt: b.createdAt,
      })),
  "logs.read": async ({ appId, lines, container }): Promise<V1Logs> => {
    if (!(await getAppById(appId!))) throw notFound("app");
    try {
      const snap = await appLogsSnapshot(appId!, { lines, container });
      const text = snap.text.endsWith("\n")
        ? snap.text.slice(0, -1)
        : snap.text;
      return {
        container: snap.container,
        lines: text ? text.split("\n") : [],
        truncated: snap.truncated,
      };
    } catch (e) {
      throw new V1Error("UNAVAILABLE", (e as Error).message);
    }
  },
  "metrics.read": async ({ appId, databaseId }) =>
    appId
      ? metrics(await getAppMetrics(appId), "app")
      : metrics(await getDatabaseMetrics(databaseId!), "database"),
  "activity.read": async ({ appId, databaseId, limit, offset }) => {
    const resource = appId ?? databaseId;
    return activity(limit + offset, resource ? [resource] : undefined);
  },
  "team.read": async (): Promise<V1Team[]> => {
    const t = await getTeam();
    return [{ id: t.id, name: t.name, slug: t.slug, createdAt: t.createdAt }];
  },
  "members.read": async (_, teamId): Promise<V1Member[]> =>
    (await listMembers()).map((m) => ({
      userId: m.userId,
      teamId,
      name: m.name,
      username: m.username,
      role: m.role,
      roleName: m.roleName,
      joinedAt: m.createdAt,
    })),
  "servers.read": async ({ serverId }) => {
    if (!serverId) return (await listServers()).map(server);
    const s = await getServer(serverId);
    return s ? [server(s)] : [];
  },
};

/** Runs one v1 read inside `execute`, so lib/data checks the badge too. */
export function runRead(
  action: V1Read,
  input: unknown,
  teamId: string,
): Promise<unknown> {
  return READS[action](input as Input, teamId);
}

const folder = (f: Folder): V1Folder => ({
  id: f.id,
  teamId: f.teamId,
  name: f.name,
  parentId: f.parentId ?? null,
  color: f.color ?? null,
  createdAt: f.createdAt,
});

const environment = (e: Environment): V1Environment => ({
  id: e.id,
  projectId: e.projectId,
  name: e.name,
  slug: e.slug,
  kind: e.kind,
  gitBranch: e.gitBranch,
  isDefault: e.isDefault,
});

const project = async (p: Project): Promise<V1Project> => ({
  id: p.id,
  teamId: p.teamId,
  name: p.name,
  slug: p.slug,
  color: p.color ?? null,
  environments: (await listEnvironmentsForProject(p.id)).map(environment),
  createdAt: p.createdAt,
});

// Each input is the MCP tool's; the same lib/data calls its GraphQL mutations make, in the same order.
const WRITES: {
  [A in WriteAction]: (i: WriteInput<A>) => Promise<unknown>;
} = {
  "folders.create": async ({ name, color, parentId }) =>
    folder(await createFolder(name, color ?? null, parentId ?? null)),
  "folders.organize": async ({ id, name, color, parentId }) => {
    if (name !== undefined) await renameFolder(id, name);
    if (color !== undefined) await setFolderColor(id, color);
    if (parentId !== undefined) await moveFolder(id, parentId);
    return null;
  },
  "folders.delete": async ({ id, deleteApps }) => {
    await deleteFolder(id, { deleteApps: deleteApps ?? false });
    return null;
  },
  "projects.create": async ({ name, color }) =>
    project(await createProject(name, color ?? null)),
  "projects.organize": async ({ id, name, color }) => {
    if (name !== undefined) await renameProject(id, name);
    if (color !== undefined) await setProjectColor(id, color);
    return null;
  },
  "projects.delete": async ({ id, deleteApps }) => {
    await deleteProject(id, { deleteApps: deleteApps ?? false });
    return null;
  },
  "environments.manage": async (i) => {
    if (i.op === "create")
      return environment(await createEnvironment(i.projectId, i.name));
    if (i.op === "delete") await deleteEnvironment(i.id);
    else {
      if (i.name !== undefined) await renameEnvironment(i.id, i.name);
      if (i.makeDefault) await setDefaultEnvironment(i.id);
      if (i.branch !== undefined) await setEnvironmentBranch(i.id, i.branch);
    }
    return null;
  },
};

/** Runs one v1 write inside `execute`: the badge carries only the action's capability. */
export function runWrite(
  action: WriteAction,
  input: unknown,
): Promise<unknown> {
  return (WRITES[action] as (i: unknown) => Promise<unknown>)(input);
}

export { storageRefusal };

// Postgres said no to a value: a key taken is CONFLICT, a value off its column's type is BAD_INPUT.
function storageFailure(e: unknown): unknown {
  const err = e as { code?: string; message?: string; cause?: unknown };
  const pg = (err.cause as typeof err | undefined)?.code
    ? (err.cause as typeof err)
    : err;
  if (pg.code === "23505")
    return new V1Error(
      "CONFLICT",
      "A row with that primary key already exists.",
    );
  if (pg.code?.startsWith("22") || pg.code === "23502")
    return new V1Error(
      "BAD_INPUT",
      pg.message ?? "A value does not fit its column.",
    );
  return e;
}

/** Runs one storage call in the extension's own schema, under a spent Decision that named the slug. */
export async function runStorage(
  call: StorageCall,
  input: Record<string, unknown>,
  slug: string,
): Promise<unknown> {
  try {
    return await runStorageCall(slug, call, input);
  } catch (e) {
    throw storageFailure(e);
  }
}
