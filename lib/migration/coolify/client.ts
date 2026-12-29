import type { SourceCredential } from "../source";
import { REQUEST_TIMEOUT_MS, sendRequest } from "../transport";
import type {
  CoolifyApplication,
  CoolifyDatabase,
  CoolifyDatabaseBackup,
  CoolifyEnv,
  CoolifyEnvironment,
  CoolifyProject,
  CoolifyS3Storage,
  CoolifyScheduledTask,
  CoolifyServer,
  CoolifyServerResource,
  CoolifyService,
  CoolifyStorages,
  CoolifyTeam,
  CoolifyUser,
} from "./api-types";
import { COOLIFY_PANEL, get, getOr, post, request } from "./request";

const asArray = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

export async function listProjects(
  c: SourceCredential,
): Promise<CoolifyProject[]> {
  return asArray<CoolifyProject>(await get<unknown>(c, "projects"));
}

export async function listEnvironments(
  c: SourceCredential,
  projectUuid: string,
): Promise<CoolifyEnvironment[]> {
  return asArray<CoolifyEnvironment>(
    await get<unknown>(c, `projects/${projectUuid}/environments`),
  );
}

export async function listApplications(
  c: SourceCredential,
): Promise<CoolifyApplication[]> {
  return asArray<CoolifyApplication>(await get<unknown>(c, "applications"));
}

export async function listServices(
  c: SourceCredential,
): Promise<CoolifyService[]> {
  return asArray<CoolifyService>(await get<unknown>(c, "services"));
}

export async function listDatabases(
  c: SourceCredential,
): Promise<CoolifyDatabase[]> {
  return asArray<CoolifyDatabase>(await get<unknown>(c, "databases"));
}

export async function listServers(
  c: SourceCredential,
): Promise<CoolifyServer[]> {
  return asArray<CoolifyServer>(await getOr<unknown>(c, "servers", []));
}

export async function listServerResources(
  c: SourceCredential,
  serverUuid: string,
): Promise<CoolifyServerResource[]> {
  return asArray<CoolifyServerResource>(
    await getOr<unknown>(c, `servers/${serverUuid}/resources`, []),
  );
}

export function getApplication(
  c: SourceCredential,
  uuid: string,
): Promise<CoolifyApplication> {
  return get<CoolifyApplication>(c, `applications/${uuid}`);
}

export function getService(
  c: SourceCredential,
  uuid: string,
): Promise<CoolifyService> {
  return get<CoolifyService>(c, `services/${uuid}`);
}

export function getDatabase(
  c: SourceCredential,
  uuid: string,
): Promise<CoolifyDatabase> {
  return get<CoolifyDatabase>(c, `databases/${uuid}`);
}

export type CoolifyResourceGroup = "applications" | "services" | "databases";

export async function listEnvs(
  c: SourceCredential,
  group: CoolifyResourceGroup,
  uuid: string,
): Promise<CoolifyEnv[]> {
  return asArray<CoolifyEnv>(
    await getOr<unknown>(c, `${group}/${uuid}/envs`, []),
  );
}

export function listStorages(
  c: SourceCredential,
  group: CoolifyResourceGroup,
  uuid: string,
): Promise<CoolifyStorages> {
  return getOr<CoolifyStorages>(c, `${group}/${uuid}/storages`, {});
}

export async function listScheduledTasks(
  c: SourceCredential,
  group: "applications" | "services",
  uuid: string,
): Promise<CoolifyScheduledTask[]> {
  return asArray<CoolifyScheduledTask>(
    await getOr<unknown>(c, `${group}/${uuid}/scheduled-tasks`, []),
  );
}

export async function listS3Storages(
  c: SourceCredential,
): Promise<CoolifyS3Storage[]> {
  return asArray<CoolifyS3Storage>(await getOr<unknown>(c, "s3-storages", []));
}

export async function listDatabaseBackups(
  c: SourceCredential,
  uuid: string,
): Promise<CoolifyDatabaseBackup[]> {
  return asArray<CoolifyDatabaseBackup>(
    await getOr<unknown>(c, `databases/${uuid}/backups`, []),
  );
}

export function currentTeam(c: SourceCredential): Promise<CoolifyTeam | null> {
  return getOr<CoolifyTeam | null>(c, "team", null);
}

export async function listTeamMembers(
  c: SourceCredential,
): Promise<CoolifyUser[]> {
  return asArray<CoolifyUser>(await getOr<unknown>(c, "team/members", []));
}

export async function listSharedEnvs(
  c: SourceCredential,
  scope:
    | { level: "team" }
    | { level: "project"; projectUuid: string }
    | { level: "environment"; projectUuid: string; environment: string }
    | { level: "server"; serverUuid: string },
): Promise<CoolifyEnv[]> {
  const path =
    scope.level === "team"
      ? "team/envs"
      : scope.level === "project"
        ? `projects/${scope.projectUuid}/envs`
        : scope.level === "server"
          ? `servers/${scope.serverUuid}/envs`
          : `projects/${scope.projectUuid}/environments/${encodeURIComponent(
              scope.environment,
            )}/envs`;
  return asArray<CoolifyEnv>(await get<unknown>(c, path));
}

export function stopResource(
  c: SourceCredential,
  group: CoolifyResourceGroup,
  uuid: string,
): Promise<unknown> {
  return post<unknown>(c, `${group}/${uuid}/stop`);
}

export function startResource(
  c: SourceCredential,
  group: CoolifyResourceGroup,
  uuid: string,
): Promise<unknown> {
  return post<unknown>(c, `${group}/${uuid}/start`);
}

export async function canStop(c: SourceCredential): Promise<boolean> {
  const res = await request(c, "GET", "applications/deplo-probe/stop");
  return res.status !== 403;
}

export async function resourceStatus(
  c: SourceCredential,
  group: CoolifyResourceGroup,
  uuid: string,
): Promise<string> {
  return (await resourceState(c, group, uuid)).status;
}

export async function resourceState(
  c: SourceCredential,
  group: CoolifyResourceGroup,
  uuid: string,
): Promise<{ status: string; compose: string }> {
  const row = await getOr<{
    status?: unknown;
    docker_compose_raw?: unknown;
    docker_compose?: unknown;
  } | null>(c, `${group}/${uuid}`, null);
  const compose =
    typeof row?.docker_compose_raw === "string"
      ? row.docker_compose_raw
      : typeof row?.docker_compose === "string"
        ? row.docker_compose
        : "";
  return {
    status: typeof row?.status === "string" ? row.status : "",
    compose,
  };
}

export async function panelFromHealth(
  baseUrl: string,
): Promise<"coolify" | "dokploy" | null> {
  try {
    const res = await sendRequest(
      baseUrl,
      `${baseUrl}/api/health`,
      {
        method: "GET",
        headers: { Accept: "text/plain", "User-Agent": "deplo" },
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
      COOLIFY_PANEL,
    );
    if (!res.ok) return null;
    const body = (await res.text().catch(() => "")).trim();
    if (/^ok$/i.test(body)) return "coolify";
    try {
      const parsed: unknown = JSON.parse(body);
      if (
        parsed &&
        typeof parsed === "object" &&
        (parsed as { ok?: unknown }).ok === true
      )
        return "dokploy";
    } catch {}
    return null;
  } catch {
    return null;
  }
}
