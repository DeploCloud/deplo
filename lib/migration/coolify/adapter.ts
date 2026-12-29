import { mapLimit } from "../../utils";
import { blocker, type Note } from "../note";
import type { MigrationSourceClient, SourceCredential } from "../source";
import type {
  SourceApplication,
  SourceCompose,
  SourceDatabase,
  SourceDbKind,
  SourceEnvironment,
  SourceMember,
  SourceProject,
  SourceSchedule,
  SourceServer,
  SourceSharedEnv,
} from "../model";
import {
  currentTeam,
  getApplication,
  getDatabase,
  getService as getServiceRow,
  listApplications,
  canStop,
  listDatabaseBackups,
  listDatabases,
  listEnvironments,
  listEnvs,
  listProjects,
  listS3Storages,
  listScheduledTasks,
  listServers,
  listServices,
  listSharedEnvs,
  listStorages,
  listTeamMembers,
  type CoolifyResourceGroup,
} from "./client";
import { coolifyApplication } from "./map/applications";
import { coolifyCompose } from "./map/compose";
import {
  coolifyDatabase,
  coolifyDbKindOf,
  coolifyDbSecretsVisible,
} from "./map/databases";
import { coolifyEnvBlob, withoutPanelInternals } from "./map/env";
import {
  coolifyDestination,
  coolifyIsPanelHost,
  coolifyMember,
  coolifySchedule,
  coolifyServer,
} from "./map/instance";
import { coolifyMounts } from "./map/mounts";
import {
  translateError,
  userError,
  type ErrorKey,
} from "../../i18n/user-error";
import type { CoolifyEnv, CoolifyEnvironment } from "./api-types";
import { COOLIFY_PANEL } from "./request";
import { serviceRuntime, startService, stopService } from "./service-runtime";
import {
  resolveGroup,
  resourceIndex,
  serverOfResource,
  CONCURRENCY,
} from "./resource-index";

async function tree(c: SourceCredential): Promise<SourceProject[]> {
  const [projects, applications, services, databases, serverOf] =
    await Promise.all([
      listProjects(c),
      listApplications(c),
      listServices(c),
      listDatabases(c),
      serverOfResource(c),
    ]);

  const envsByProject = new Map<string, CoolifyEnvironment[]>();
  const sharedByProject = new Map<string, SourceSharedEnv | null>();
  const sharedByEnv = new Map<string, SourceSharedEnv | null>();
  const notesByProject = new Map<string, string[]>();
  const notesByEnv = new Map<string, string[]>();
  await mapLimit(projects, CONCURRENCY, async (p) => {
    const envs = await listEnvironments(c, p.uuid);
    envsByProject.set(p.uuid, envs);
    try {
      sharedByProject.set(
        p.uuid,
        sharedRead(
          await listSharedEnvs(c, { level: "project", projectUuid: p.uuid }),
        ),
      );
    } catch (e) {
      notesByProject.set(p.uuid, [sharedLevelNote("project", p.name ?? "", e)]);
    }
    await mapLimit(envs, CONCURRENCY, async (e) => {
      const name = e.name?.trim() || String(e.uuid ?? e.id);
      try {
        sharedByEnv.set(
          `${p.uuid}/${e.id}`,
          sharedRead(
            await listSharedEnvs(c, {
              level: "environment",
              projectUuid: p.uuid,
              environment: name,
            }),
          ),
        );
      } catch (err) {
        notesByEnv.set(`${p.uuid}/${e.id}`, [
          sharedLevelNote("environment", name, err),
        ]);
      }
    });
  });

  return projects.map((p) => {
    const environments: SourceEnvironment[] = (
      envsByProject.get(p.uuid) ?? []
    ).map((e) => {
      const env: SourceEnvironment = {
        environmentId: String(e.uuid ?? e.id),
        name: e.name?.trim() || "production",
        env: sharedByEnv.get(`${p.uuid}/${e.id}`)?.env ?? null,
        secretEnvKeys:
          sharedByEnv.get(`${p.uuid}/${e.id}`)?.secretEnvKeys ?? null,
        platformNotes: notesByEnv.get(`${p.uuid}/${e.id}`) ?? null,
        applications: [],
        compose: [],
      };
      const here = (id: number | null | undefined) => id === e.id;
      const extras = (uuid: string) => ({
        serverId: serverOf.get(uuid) ?? "",
        environmentId: env.environmentId,
      });

      for (const a of applications) {
        if (!here(a.environment_id)) continue;
        if (a.build_pack === "dockercompose")
          env.compose!.push(coolifyCompose(a, extras(a.uuid)).value);
        else env.applications!.push(coolifyApplication(a, extras(a.uuid)));
      }
      for (const s of services)
        if (here(s.environment_id))
          env.compose!.push(coolifyCompose(s, extras(s.uuid)).value);
      for (const d of databases) {
        if (!here(d.environment_id)) continue;
        const kind = coolifyDbKindOf(d) ?? "unknown";
        const list = (env[kind] ??= []) as SourceDatabase[];
        list.push(coolifyDatabase(d, kind, extras(d.uuid)));
      }
      return env;
    });

    return {
      projectId: p.uuid,
      name: p.name?.trim() || p.uuid,
      description: p.description ?? null,
      env: sharedByProject.get(p.uuid)?.env ?? null,
      secretEnvKeys: sharedByProject.get(p.uuid)?.secretEnvKeys ?? null,
      platformNotes: notesByProject.get(p.uuid) ?? null,
      environments,
    };
  });
}

function sharedLevelNote(
  level: "team" | "project" | "environment" | "server",
  name: string,
  e: unknown,
): string {
  const why = e instanceof Error ? e.message : "it refused the request";
  const what = name ? `${level} "${name}"` : `${level}`;
  return `{panel} would not answer for the ${what} shared variables (${why}), so none of them came across. Copy them in under Variables.`;
}

function sharedRead(rows: CoolifyEnv[]): SourceSharedEnv | null {
  const read = coolifyEnvBlob(rows);
  const env = withoutPanelInternals(read.blob);
  return env ? { env, secretEnvKeys: read.secretKeys } : null;
}

async function detail(
  c: SourceCredential,
  kind: string,
  id: string,
): Promise<SourceApplication | SourceCompose | SourceDatabase> {
  const group = await resolveGroup(c, kind, id);
  const [envRows, storages, index] = await Promise.all([
    listEnvs(c, group, id),
    listStorages(c, group, id),
    resourceIndex(c),
  ]);
  const env = coolifyEnvBlob(envRows);
  const { mounts } = coolifyMounts(storages, id);
  const envNotes: Note[] = [
    ...(env.unreadableKeys.length > 0
      ? [
          blocker(
            `${env.unreadableKeys.join(", ")} arrived empty: {panel} shows those values once and does not answer with them again. Set them under Variables before deploying.`,
          ),
        ]
      : []),
    ...(env.interpolatedKeys.length > 0
      ? [
          `${env.interpolatedKeys.join(", ")} came across exactly as written, dollar signs included. {panel} had them interpolated at deploy (not marked literal), so the app there may have seen a different value - check them under Variables.`,
        ]
      : []),
  ];
  const extras = {
    env: env.blob,
    envNotes,
    sharedRefs: env.sharedRefs,
    secretEnvKeys: env.secretKeys,
    mounts,
    serverId: index.serverOf.get(id) ?? "",
    stackDir: `/data/coolify/${group}/${id}`,
  };

  if (group === "databases") {
    const row = await getDatabase(c, id);
    const engine = coolifyDbKindOf(row) ?? (kind as SourceDbKind);
    const unread: string[] = [];
    const [schedules, stores] = await Promise.all([
      listDatabaseBackups(c, id).catch((e) => {
        unread.push(
          `{panel} would not answer for its backup schedules (${e instanceof Error ? e.message : "refused"}), so none came across - set them under Backups.`,
        );
        return [];
      }),
      listS3Storages(c).catch((e) => {
        unread.push(
          `{panel} would not answer for its S3 storages (${e instanceof Error ? e.message : "refused"}), so its backup destination could not be named.`,
        );
        return [];
      }),
    ]);
    envNotes.push(...unread);
    const storeFor = (b: { s3_storage_id?: number | null }) =>
      stores.find((st) => st.id != null && st.id === b.s3_storage_id)?.name ??
      (stores.length === 1 ? (stores[0].name ?? null) : null);
    const backups = schedules
      .filter((b) => coolifyBackupIsFor(b, engine))
      .filter((b) => b.frequency?.trim())
      .map((b) => ({
        schedule: b.frequency!.trim(),
        enabled: b.enabled !== false,
        keepLatestCount: b.database_backup_retention_amount_s3 || null,
        destination: b.save_s3 ? { name: storeFor(b) } : null,
      }));
    return coolifyDatabase(row, engine, { ...extras, backups });
  }
  if (group === "services") {
    const row = await getServiceRow(c, id);
    return coolifyCompose(row, extras).value;
  }

  const row = await getApplication(c, id);
  if (row.build_pack === "dockercompose")
    return coolifyCompose(row, extras).value;
  return coolifyApplication(row, {
    ...extras,
    previewEnv: env.previewBlob || undefined,
    basicAuth:
      row.is_http_basic_auth_enabled &&
      row.http_basic_auth_username &&
      row.http_basic_auth_password
        ? {
            username: row.http_basic_auth_username,
            password: row.http_basic_auth_password,
          }
        : null,
  });
}

const refused = (key: ErrorKey) =>
  userError(key, {
    recipe: (l) => translateError(l, "migrations.coolify.tokenRecipe"),
  });

async function assertReadable(c: SourceCredential): Promise<void> {
  await assertValuesReadable(c);
  await assertComposeReadable(c);
  if (!(await canStop(c))) throw refused("migrations.coolify.cannotStop");
}

async function assertComposeReadable(c: SourceCredential): Promise<void> {
  const services = await listServices(c);
  if (services.length === 0) return;
  const row = await getServiceRow(c, services[0].uuid).catch(() => null);
  if (!row) return;
  if (row.docker_compose_raw?.trim() || row.docker_compose?.trim()) return;
  throw refused("migrations.coolify.cannotReadCompose");
}

const BACKUP_CLASS: Record<string, string> = {
  postgres: "StandalonePostgresql",
  mysql: "StandaloneMysql",
  mariadb: "StandaloneMariadb",
  mongo: "StandaloneMongodb",
  redis: "StandaloneRedis",
  clickhouse: "StandaloneClickhouse",
  keydb: "StandaloneKeydb",
  dragonfly: "StandaloneDragonfly",
};

function coolifyBackupIsFor(
  b: { database_type?: string | null },
  engine: string,
): boolean {
  const cls = BACKUP_CLASS[engine];
  const type = b.database_type?.trim();
  return !cls || !type || type.endsWith(cls);
}

async function assertValuesReadable(c: SourceCredential): Promise<void> {
  const databases = (await listDatabases(c)).filter((d) => coolifyDbKindOf(d));
  if (databases.length > 0) {
    const visible = databases.some((d) =>
      coolifyDbSecretsVisible(d, coolifyDbKindOf(d)!),
    );
    if (!visible) throw refused("migrations.coolify.cannotReadValues");
    return;
  }

  const [applications, services] = await Promise.all([
    listApplications(c),
    listServices(c),
  ]);
  const probe: { group: CoolifyResourceGroup; uuid: string } | null =
    applications[0]
      ? { group: "applications", uuid: applications[0].uuid }
      : services[0]
        ? { group: "services", uuid: services[0].uuid }
        : null;
  if (!probe) return;
  if (coolifyEnvBlob(await listEnvs(c, probe.group, probe.uuid)).masked)
    throw refused("migrations.coolify.cannotReadValues");
}

export function coolifyClient(c: SourceCredential): MigrationSourceClient {
  return {
    platform: "coolify",
    baseUrl: c.baseUrl,
    displayName: COOLIFY_PANEL.name,

    assertReadable: () => assertReadable(c),
    listProjects: () => tree(c),

    getEnvironment: async () => null,

    getService: (kind, id) => detail(c, kind, id),

    getResolvedCompose: async () => null,

    listServers: async (): Promise<SourceServer[]> =>
      (await listServers(c))
        .filter((s) => !coolifyIsPanelHost(s))
        .map(coolifyServer),

    listMembers: async (): Promise<SourceMember[]> =>
      (await listTeamMembers(c)).map(coolifyMember),

    sourceTeam: async () => {
      const t = await currentTeam(c);
      return {
        id: t?.id != null ? String(t.id) : null,
        name: t?.name?.trim() || null,
      };
    },
    otherTeams: async () => null,

    listSchedules: async (kind, id): Promise<SourceSchedule[]> => {
      const group = await resolveGroup(c, kind, id);
      if (group === "databases") return [];
      return (await listScheduledTasks(c, group, id)).map(coolifySchedule);
    },

    teamSharedEnv: async () =>
      sharedRead(await listSharedEnvs(c, { level: "team" })),

    serverSharedEnv: async (sourceServerId) => {
      const uuid = (await listServers(c)).find(
        (s) => (coolifyIsPanelHost(s) ? "" : s.uuid) === sourceServerId,
      )?.uuid;
      if (!uuid) return null;
      return sharedRead(
        await listSharedEnvs(c, { level: "server", serverUuid: uuid }),
      );
    },

    listBackupDestinations: async () =>
      (await listS3Storages(c))
        .map(coolifyDestination)
        .filter((d): d is NonNullable<typeof d> => d != null),

    serviceRuntime: (svc) => serviceRuntime(c, svc),
    stopService: (kind, id) => stopService(c, kind, id),
    startService: (kind, id) => startService(c, kind, id),

    platformNetworks: (svc) => [svc.id, "coolify"],
  };
}
