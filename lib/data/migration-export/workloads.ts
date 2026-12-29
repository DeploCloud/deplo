import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  backupDestination as destTable,
  backupRuns as runsTable,
  backups as backupsTable,
} from "../../db/schema/control-plane/backups";
import {
  cronJobEnv as cronEnvTable,
  cronJobs as cronTable,
} from "../../db/schema/control-plane/crons";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { appBasicAuthUsers as basicAuthTable } from "../../db/schema/control-plane/domains";
import { appPreviewEnvVars as previewVarsTable } from "../../db/schema/control-plane/env-vars";
import { decryptSecretOrThrow, tryDecryptSecret } from "../../crypto";
import { parseConnectionPassword } from "../../deploy/database-compose";
import type {
  DeploExportApp,
  DeploExportBackup,
  DeploExportBackupRun,
  DeploExportCertificate,
  DeploExportCron,
  DeploExportData,
  DeploExportDatabase,
  DeploExportDomain,
  DeploExportPreview,
} from "../../migration/deplo/export-shape";
import {
  loadAppsByTeam,
  loadDomainsForApps,
  loadEnvVarsForApps,
} from "../app-graph-load";
import { assembleDatabase } from "../backups/rows";
import { mountsByDatabase } from "../databases/rows";
import { generatedDomainZone } from "../instance-settings/generated-zone";
import { isThrowawayHost } from "../../migration/map/domains";
import { landedFor } from "../migration-data/landed-targets";
import { appCapabilitiesForTeam } from "../node-access";
import { covers, loadCertificates } from "../certificates/uses";
import { isInstanceAdmin } from "../../membership";

function opened(enc: string): string | null {
  const res = tryDecryptSecret(enc);
  return res.ok ? res.value : null;
}

function groupBy<T>(rows: T[], key: (r: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    if (!k) continue;
    out.set(k, [...(out.get(k) ?? []), r]);
  }
  return out;
}

async function dataOf(
  teamId: string,
  targetKind: "app" | "database",
  targetId: string,
): Promise<DeploExportData> {
  const landed = await landedFor(teamId, { targetKind, targetId });
  return {
    volumes: landed?.volumes ?? [],
    hostMounts: landed?.hostMounts ?? [],
  };
}

async function schedulesFor(teamId: string) {
  const db = getDb();
  const [crons, cronEnv, backups, runs, destinations] = await Promise.all([
    db.select().from(cronTable).where(eq(cronTable.teamId, teamId)),
    db
      .select({
        jobId: cronEnvTable.jobId,
        key: cronEnvTable.key,
        valueEnc: cronEnvTable.valueEnc,
      })
      .from(cronEnvTable)
      .innerJoin(cronTable, eq(cronTable.id, cronEnvTable.jobId))
      .where(eq(cronTable.teamId, teamId)),
    db.select().from(backupsTable).where(eq(backupsTable.teamId, teamId)),
    db
      .select()
      .from(runsTable)
      .where(and(eq(runsTable.teamId, teamId), eq(runsTable.status, "success")))
      .orderBy(runsTable.seq),
    db
      .select({ id: destTable.id, name: destTable.name })
      .from(destTable)
      .where(eq(destTable.teamId, teamId)),
  ]);
  const destName = new Map(destinations.map((d) => [d.id, d.name]));
  const envBy = groupBy(cronEnv, (e) => e.jobId);
  const cron =
    (notes: string[]) =>
    (r: (typeof crons)[number]): DeploExportCron => ({
      name: r.name,
      description: r.description,
      schedule: r.schedule,
      timezone: r.timezone,
      shell: r.shell,
      command: r.command,
      service: r.service,
      enabled: r.enabled,
      timeoutSeconds: r.timeoutSeconds,
      maxAttempts: r.maxAttempts,
      overlap: r.overlap,
      keepRuns: r.keepRuns,
      workdir: r.workdir,
      user: r.user,
      env: (envBy.get(r.id) ?? []).flatMap((e) => {
        const value = opened(e.valueEnc);
        if (value === null) {
          notes.push(
            `${e.key} of cron job ${r.name} could not be decrypted on {panel}, so it did not come across. Set it under Crons.`,
          );
          return [];
        }
        return [{ key: e.key, value }];
      }),
    });
  const backup = (r: (typeof backups)[number]): DeploExportBackup => ({
    schedule: r.schedule,
    enabled: r.enabled,
    retentionCount: r.retentionCount,
    destination: destName.get(r.destinationId) ?? null,
    timezone: r.timezone,
  });
  const runsBy = groupBy(runs, (r) => r.appId ?? r.databaseId);
  const restorePoints = (id: string): DeploExportBackupRun[] =>
    (runsBy.get(id) ?? []).flatMap((r) => {
      const destination = destName.get(r.destinationId);
      if (!destination || !r.objectKey) return [];
      return [
        {
          destination,
          objectKey: r.objectKey,
          sizeBytes: r.sizeBytes,
          decryptedSizeBytes: r.decryptedSizeBytes,
          sha256: r.sha256,
          startedAt: r.startedAt,
          finishedAt: r.finishedAt,
        },
      ];
    });
  return {
    appCrons: groupBy(crons, (r) => r.appId),
    dbCrons: groupBy(crons, (r) => r.databaseId),
    appBackups: groupBy(backups, (r) => r.appId),
    dbBackups: groupBy(backups, (r) => r.databaseId),
    cron,
    backup,
    restorePoints,
  };
}

// A key is a secret: it leaves only for whoever could upload one, and only one shared with the team.
async function customCertificates(
  teamId: string,
): Promise<(host: string) => DeploExportCertificate> {
  const admin = await isInstanceAdmin();
  const certs = admin ? await loadCertificates() : [];
  return (host) => {
    if (!admin) return { withheld: "admin" };
    const found = certs
      .filter((c) => covers(c, host, teamId))
      .sort((a, b) => b.info!.notAfter.localeCompare(a.info!.notAfter))[0];
    return found
      ? {
          certPem: found.certPem,
          keyPem: decryptSecretOrThrow(
            found.keyPemEnc,
            "a TLS certificate's private key",
          ),
        }
      : { withheld: "missing" };
  };
}

// A private folder hides its apps from a team-wide member too, so the export reads what the caller can reveal.
export async function exportApps(
  teamId: string,
): Promise<{ apps: DeploExportApp[]; withheld: number }> {
  const db = getDb();
  const all = (await loadAppsByTeam(teamId)).filter((a) => !a.deletingAt);
  const reach = await appCapabilitiesForTeam(
    teamId,
    all.map((a) => ({
      id: a.id,
      folderId: a.folderId ?? null,
      projectId: a.projectId ?? null,
      environmentId: a.environmentId ?? null,
    })),
  );
  const apps = all.filter((a) => reach.get(a.id)?.includes("reveal_secrets"));
  const withheld = all.length - apps.length;
  const ids = apps.map((a) => a.id);
  if (ids.length === 0) return { apps: [], withheld };
  const [vars, domains, basicAuth, schedules, previews, previewVars] =
    await Promise.all([
      loadEnvVarsForApps(ids),
      loadDomainsForApps(ids),
      db
        .select()
        .from(basicAuthTable)
        .where(inArray(basicAuthTable.appId, ids)),
      schedulesFor(teamId),
      db
        .select({
          appId: appsTable.id,
          baseDomain: appsTable.previewBaseDomain,
          maxActive: appsTable.previewMaxActive,
          ttlDays: appsTable.previewTtlDays,
          forkPolicy: appsTable.previewForkPolicy,
          serverId: appsTable.previewServerId,
          https: appsTable.previewHttps,
          autoDeploy: appsTable.previewAutoDeploy,
          port: appsTable.previewPort,
          buildDrafts: appsTable.previewBuildDrafts,
          comment: appsTable.previewComment,
          requiredLabels: appsTable.previewRequiredLabels,
          hookTokenEnc: appsTable.deployHookTokenEnc,
        })
        .from(appsTable)
        .where(inArray(appsTable.id, ids)),
      db
        .select()
        .from(previewVarsTable)
        .where(inArray(previewVarsTable.appId, ids))
        .orderBy(asc(previewVarsTable.key)),
    ]);
  const hookUsed = new Set<string>();
  const previewBy = new Map(
    previews.map(
      ({ appId, hookTokenEnc, ...p }): [string, DeploExportPreview] => {
        if (hookTokenEnc) hookUsed.add(appId);
        return [appId, p];
      },
    ),
  );
  const previewVarsBy = groupBy(previewVars, (v) => v.appId);
  const varsBy = groupBy(vars, (v) => v.appId);
  const domainsBy = groupBy(domains, (d) => d.appId);
  const zone = await generatedDomainZone();
  const authBy = groupBy(basicAuth, (b) => b.appId);
  const certificateOf = await customCertificates(teamId);

  const out: DeploExportApp[] = [];
  for (const a of apps) {
    const notes: string[] = [];
    const env = (varsBy.get(a.id) ?? []).flatMap((v) => {
      const value = opened(v.valueEnc);
      if (value === null) {
        notes.push(
          `${v.key} could not be decrypted on {panel}, so it did not come across. Set it under Variables.`,
        );
        return [];
      }
      return [
        {
          key: v.key,
          value,
          secret: v.type === "secret",
          targets: v.targets,
        },
      ];
    });
    const auth = (authBy.get(a.id) ?? []).flatMap((b) => {
      const password = opened(b.passwordEnc);
      if (password === null) {
        notes.push(
          `The basic-auth password of ${b.username} could not be decrypted on {panel}. Add that user again under Access.`,
        );
        return [];
      }
      return [{ username: b.username, password }];
    });
    const previewEnv = (previewVarsBy.get(a.id) ?? []).flatMap((v) => {
      const value = opened(v.valueEnc);
      if (value === null) {
        notes.push(
          `The preview override ${v.key} could not be decrypted on {panel}, so it did not come across. Set it under Previews.`,
        );
        return [];
      }
      return [{ key: v.key, value, secret: v.type === "secret" }];
    });
    out.push({
      id: a.id,
      name: a.name,
      slug: a.slug,
      projectId: a.projectId ?? null,
      environmentId: a.environmentId ?? null,
      folderId: a.folderId ?? null,
      serverId: a.serverId,
      status: a.status,
      source: a.source,
      repo: a.repo,
      dockerImage: a.dockerImage,
      compose: a.compose,
      files: a.mounts ?? [],
      volumes: a.volumes ?? [],
      ports: a.ports ?? [],
      build: a.build,
      autoDeploy: a.autoDeploy,
      previewEnabled: a.previewEnabled,
      resources: a.resources,
      healthCheck: a.healthCheck,
      logo: a.logo,
      env,
      domains: await Promise.all(
        (domainsBy.get(a.id) ?? []).map(
          async (d): Promise<DeploExportDomain> => ({
            host: d.name,
            port: d.port ?? null,
            pathPrefix: d.pathPrefix ?? "",
            stripPrefix: d.stripPrefix ?? false,
            service: d.service ?? null,
            https: d.entrypoint !== "web",
            certProvider: d.certProvider ?? null,
            primary: d.primary,
            redirectTo: d.redirectTo,
            // "auto" says it came with the app: a real domain typed when the app was made has it too.
            generated:
              d.source === "auto" &&
              (isThrowawayHost(d.name) ||
                (!!zone && d.name.endsWith(`.${zone}`))),
            entrypoint: d.entrypoint ?? null,
            middlewares: d.middlewares ?? [],
            corsOrigins: d.corsOrigins ?? [],
            securityHeaders: d.securityHeaders ?? true,
            proxied: d.proxied === true,
            ...(d.certProvider === "custom"
              ? { certificate: certificateOf(d.name) }
              : {}),
          }),
        ),
      ),
      basicAuth: auth,
      crons: (schedules.appCrons.get(a.id) ?? []).map(schedules.cron(notes)),
      cronEnabled: a.cronEnabled,
      backups: (schedules.appBackups.get(a.id) ?? []).map(schedules.backup),
      backupRuns: schedules.restorePoints(a.id),
      data: await dataOf(teamId, "app", a.id),
      notes,
      upload:
        a.source === "upload" && a.upload
          ? {
              filename: a.upload.filename,
              size: a.upload.size,
              uploadedAt: a.upload.uploadedAt,
            }
          : null,
      preview: previewBy.get(a.id),
      previewEnv,
      composeUpArgs: a.composeUpArgs,
      rollbackKeep: a.rollbackKeep,
      deployHook: { enabled: a.deployHookEnabled, used: hookUsed.has(a.id) },
    });
  }
  return { apps: out, withheld };
}

export async function exportDatabases(
  teamId: string,
): Promise<DeploExportDatabase[]> {
  const rows = await getDb()
    .select()
    .from(databasesTable)
    .where(eq(databasesTable.teamId, teamId));
  if (rows.length === 0) return [];
  const [mounts, schedules] = await Promise.all([
    mountsByDatabase(rows.map((r) => r.id)),
    schedulesFor(teamId),
  ]);
  const out: DeploExportDatabase[] = [];
  for (const row of rows) {
    const d = assembleDatabase(row, mounts.get(row.id) ?? []);
    const conn = opened(d.connectionStringEnc);
    const notes = conn
      ? []
      : [
          "Its password could not be decrypted on {panel}, so the database here has a new one. Update every app that connects to it.",
        ];
    out.push({
      id: d.id,
      name: d.name,
      type: d.type,
      version: d.version,
      host: d.host,
      username: d.username,
      dbName: d.dbName,
      password: conn ? parseConnectionPassword(conn) : "",
      environmentId: d.environmentId,
      serverId: d.serverId,
      status: d.status,
      exposedPort: d.exposedPublicly ? d.exposedPort : null,
      customImage: d.customImage,
      customCommand: d.customCommand,
      resources: d.resources,
      mounts: d.mounts,
      crons: (schedules.dbCrons.get(d.id) ?? []).map(schedules.cron(notes)),
      cronEnabled: d.cronEnabled,
      backups: (schedules.dbBackups.get(d.id) ?? []).map(schedules.backup),
      backupRuns: schedules.restorePoints(d.id),
      data: await dataOf(teamId, "database", d.id),
      notes,
    });
  }
  return out;
}
