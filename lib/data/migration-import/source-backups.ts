import "server-only";

import { and, eq } from "drizzle-orm";
import { blocker, type Note } from "../../migration/note";

import { getDb } from "../../db/client";
import {
  backupDestination as destTable,
  backupRuns as backupRunsTable,
  backups as backupsTable,
} from "../../db/schema/control-plane/backups";
import { encryptSecret, tryDecryptSecret } from "../../crypto";
import { newId } from "../../ids";
import { requireActiveTeamId } from "../../membership";
import { sourceClient } from "../../migration/source";
import type { SourceCredential } from "../../migration/source";
import type {
  SourceBackupDestination,
  SourceBackupRun,
  SourceBackupSchedule,
  SourceS3Destination,
  SourceServerDestination,
} from "../../migration/model";
import type { S3Provider } from "../../types/backup";
import type { Report } from "./run-report";
import { lines, reason, reportText } from "../../migration/report-text";

// A destination here, by the source's name for it. `copiedFrom` set: its restore points open here.
interface LandedDestination {
  id: string;
  copiedFrom: string | null;
  why: string;
  // They sit on a disk only the source reaches, so that server has to stay.
  onDisk?: boolean;
}
export type LandedDestinations = Map<string, LandedDestination>;

type BackupTarget = { kind: "app" | "database"; id: string; name: string };

export async function landSourceBackups(
  backups: SourceBackupSchedule[] | null | undefined,
  destinations: LandedDestinations | undefined,
  target: BackupTarget,
  notes: Note[],
  runs?: SourceBackupRun[] | null,
  opts: { paused?: boolean } = {},
): Promise<number> {
  const schedules = (backups ?? []).filter((b) => b?.schedule?.trim());
  const landed =
    schedules.length > 0
      ? await landSchedules(schedules, destinations, target, notes, opts)
      : 0;
  if (runs?.length) await landRestorePoints(runs, destinations, target, notes);
  return landed;
}

async function landSchedules(
  schedules: SourceBackupSchedule[],
  destinations: LandedDestinations | undefined,
  target: BackupTarget,
  notes: Note[],
  opts: { paused?: boolean },
): Promise<number> {
  const { createBackup } = await import("../backups/schedules");
  let landed = 0;
  const held = new Set(
    (
      await getDb()
        .select({
          schedule: backupsTable.schedule,
          destinationId: backupsTable.destinationId,
        })
        .from(backupsTable)
        .where(
          target.kind === "app"
            ? eq(backupsTable.appId, target.id)
            : eq(backupsTable.databaseId, target.id),
        )
    ).map((b) => `${b.schedule}|${b.destinationId}`),
  );
  const seen = new Map<
    string,
    { schedule: string; names: string[]; count: number }
  >();
  for (const b of schedules) {
    const schedule = b.schedule!.trim();
    const destName = b.destination?.name?.trim() ?? "";
    const item = b.volumeName?.trim() || b.serviceName?.trim() || "";
    const what =
      target.kind === "database"
        ? "database"
        : b.volumeName?.trim()
          ? "volume"
          : item
            ? "service"
            : "dump";
    const key = `${schedule}|${destName.toLowerCase()}`;
    const folded = seen.get(key) ?? { schedule, names: [], count: 0 };
    seen.set(key, folded);
    folded.count++;
    if (item) folded.names.push(item);
    if (folded.count > 1) continue;
    const destinationId = destName
      ? destinations?.get(destName.toLowerCase())?.id
      : undefined;
    const line = { what, item, schedule, destination: destName || "none" };
    if (!destinationId) {
      notes.push(blocker(reportText("backups.noDestination", line)));
      continue;
    }
    if (held.has(`${schedule}|${destinationId}`)) continue;
    const paused = b.enabled === false;
    try {
      await createBackup({
        name: `${target.name} to ${destName}`,
        targetKind: target.kind,
        appId: target.kind === "app" ? target.id : null,
        databaseId: target.kind === "database" ? target.id : null,
        destinationId,
        schedule,
        timezone: b.timezone,
        retentionCount:
          typeof b.keepLatestCount === "number" && b.keepLatestCount > 0
            ? b.keepLatestCount
            : 7,
        enabled: !paused && !opts.paused,
      });
      landed++;
      notes.push(
        lines(
          reportText("backups.scheduleKept", {
            ...line,
            paused: paused ? "before" : opts.paused ? "now" : "no",
          }),
          what !== "database" && reportText("backups.wholeApp", line),
        ),
      );
    } catch (e) {
      notes.push(
        blocker(
          reportText("backups.scheduleRefused", { ...line, error: reason(e) }),
        ),
      );
    }
  }
  if (target.kind === "app")
    for (const { schedule, names, count } of seen.values())
      if (count > 1)
        notes.push(
          reportText("backups.sameSchedule", {
            count,
            schedule,
            names: names.join(", ") || "none",
          }),
        );
  return landed;
}

async function landRestorePoints(
  runs: SourceBackupRun[],
  destinations: LandedDestinations | undefined,
  target: BackupTarget,
  notes: Note[],
): Promise<void> {
  const teamId = await requireActiveTeamId();
  const byDest = new Map<string, SourceBackupRun[]>();
  for (const r of runs) {
    const name = r.destination?.trim();
    if (!name || !r.objectKey) continue;
    byDest.set(name, [...(byDest.get(name) ?? []), r]);
  }
  for (const [name, points] of byDest) {
    const dest = destinations?.get(name.toLowerCase());
    const at = { count: points.length, destination: name };
    if (!dest?.copiedFrom) {
      notes.push(
        blocker(
          lines(
            reportText("backups.pointsLost", {
              ...at,
              error: dest?.why ?? reportText("backups.whyNoDestination"),
            }),
            dest?.onDisk && reportText("backups.keepServer"),
          ),
        ),
      );
      continue;
    }
    const held = new Set(
      (
        await getDb()
          .select({ objectKey: backupRunsTable.objectKey })
          .from(backupRunsTable)
          .where(
            and(
              eq(backupRunsTable.teamId, teamId),
              eq(backupRunsTable.destinationId, dest.id),
              eq(backupRunsTable.targetId, target.id),
            ),
          )
      ).map((r) => r.objectKey),
    );
    const fresh = points.filter((p) => !held.has(p.objectKey));
    // ADR-0035: a copied run is never pruned here, and deleting it forgets the row only.
    if (fresh.length > 0)
      await getDb()
        .insert(backupRunsTable)
        .values(
          fresh.map((p) => ({
            id: newId("brun"),
            teamId,
            backupId: null,
            copiedFrom: dest.copiedFrom,
            targetKind: target.kind,
            appId: target.kind === "app" ? target.id : null,
            databaseId: target.kind === "database" ? target.id : null,
            destinationId: dest.id,
            targetId: target.id,
            objectKey: p.objectKey,
            sizeBytes: p.sizeBytes,
            decryptedSizeBytes: p.decryptedSizeBytes ?? null,
            sha256: p.sha256 ?? null,
            status: "success",
            startedAt: p.startedAt,
            finishedAt: p.finishedAt ?? null,
          })),
        );
    const latest = points
      .map((p) => p.startedAt)
      .sort()
      .at(-1)!
      .slice(0, 10);
    notes.push(reportText("backups.pointsKept", { ...at, date: latest }));
  }
}

const S3_PROVIDERS: S3Provider[] = [
  "aws",
  "cloudflare-r2",
  "backblaze-b2",
  "minio",
  "digitalocean",
  "wasabi",
  "other",
];

type DestinationRow = typeof destTable.$inferSelect;

const keyOf = (row: DestinationRow): string | null =>
  row.ageIdentityEnc
    ? (() => {
        const res = tryDecryptSecret(row.ageIdentityEnc);
        return res.ok ? res.value : "";
      })()
    : null;

// The artifacts already written open only with the key they were written to.
async function adoptKey(id: string, identity: string | null): Promise<void> {
  let ageRecipient: string | null = null;
  if (identity) {
    const age = await import("age-encryption");
    ageRecipient = await age.identityToRecipient(identity);
  }
  await getDb()
    .update(destTable)
    .set({
      ageRecipient,
      ageIdentityEnc: identity ? encryptSecret(identity) : null,
    })
    .where(eq(destTable.id, id));
}

export async function importBackupDestinations(
  c: SourceCredential,
  report: Report,
  serverFor: (
    sourceServerId: string,
  ) => Promise<string | undefined> = async () => undefined,
): Promise<LandedDestinations> {
  const byName: LandedDestinations = new Map();
  let stores: SourceBackupDestination[];
  try {
    stores = await sourceClient(c).listBackupDestinations();
  } catch (e) {
    await report.notes(
      "destination",
      "backup destinations",
      [blocker(reportText("backups.destinationsUnread", { error: reason(e) }))],
      {
        kind: "destination",
      },
    );
    return byName;
  }
  if (stores.length === 0) return byName;

  const teamId = await requireActiveTeamId();
  const here = await getDb()
    .select()
    .from(destTable)
    .where(eq(destTable.teamId, teamId));
  const ctx: LandContext = { c, report, here, byName, serverFor };
  for (const store of stores)
    if (store.kind === "server") await landServerStore(store, ctx);
    else await landBucket(store, ctx);
  return byName;
}

interface LandContext {
  c: SourceCredential;
  report: Report;
  here: DestinationRow[];
  byName: LandedDestinations;
  serverFor: (sourceServerId: string) => Promise<string | undefined>;
}

async function landBucket(
  store: SourceS3Destination,
  ctx: LandContext,
): Promise<void> {
  const already = ctx.here.find(
    (d) =>
      d.kind === "s3" &&
      (d.endpoint ?? "").toLowerCase() === store.endpoint.toLowerCase() &&
      (d.bucket ?? "") === store.bucket,
  );
  if (already) {
    const sameKey =
      store.ageIdentity !== undefined && keyOf(already) === store.ageIdentity;
    ctx.byName.set(store.name.toLowerCase(), {
      id: already.id,
      copiedFrom: sameKey ? ctx.c.baseUrl : null,
      why: sameKey
        ? ""
        : reportText("backups.whyOtherKey", { name: already.name }),
    });
    await ctx.report.add({
      sourceKind: "destination",
      sourceName: store.name,
      outcome: "skipped",
      targetKind: "destination",
      targetId: already.id,
      message: reportText("backups.sameBucket"),
    });
    return;
  }
  const { accessKeyId, secretAccessKey } = store;
  if (!accessKeyId || !secretAccessKey) {
    await ctx.report.notes(
      "destination",
      store.name,
      [blocker(reportText("backups.keysHidden", { name: store.name }))],
      {
        kind: "destination",
      },
    );
    return;
  }
  const provider = S3_PROVIDERS.find((p) => p === store.provider) ?? null;
  await createAndProbe(store, ctx, async (createDestination) => {
    const created = await createDestination({
      name: store.name,
      kind: "s3",
      provider,
      endpoint: store.endpoint,
      region: store.region,
      bucket: store.bucket,
      accessKey: accessKeyId,
      secretKey: secretAccessKey,
    });
    let copiedFrom: string | null = null;
    let why = reportText("backups.whyNoKey");
    if (store.ageIdentity !== undefined)
      try {
        await adoptKey(created.id, store.ageIdentity);
        copiedFrom = ctx.c.baseUrl;
      } catch {
        why = reportText("backups.whyBadKey");
      }
    return { id: created.id, copiedFrom, why, note: null };
  });
}

async function landServerStore(
  store: SourceServerDestination,
  ctx: LandContext,
): Promise<void> {
  const server = store.serverName?.trim() || "none";
  const onDisk = {
    copiedFrom: null,
    why: reportText("backups.whyOnDisk", { server }),
    onDisk: true,
  };
  const serverId = await ctx.serverFor(store.serverId);
  if (!serverId) {
    await ctx.report.notes(
      "destination",
      store.name,
      [blocker(reportText("backups.noServer", { server }))],
      {
        kind: "destination",
      },
    );
    return;
  }
  const already = ctx.here.find(
    (d) =>
      d.kind === "server" &&
      d.serverId === serverId &&
      (d.path ?? null) === (store.path ?? null),
  );
  if (already) {
    ctx.byName.set(store.name.toLowerCase(), {
      id: already.id,
      ...onDisk,
    });
    await ctx.report.add({
      sourceKind: "destination",
      sourceName: store.name,
      outcome: "skipped",
      targetKind: "destination",
      targetId: already.id,
      message: reportText("backups.sameServer"),
    });
    return;
  }
  await createAndProbe(store, ctx, async (createDestination) => {
    const created = await createDestination({
      name: store.name,
      kind: "server",
      serverId,
      path: store.path,
    });
    if (store.ageIdentity)
      await adoptKey(created.id, store.ageIdentity).catch(() => {});
    return {
      id: created.id,
      ...onDisk,
      note: reportText("backups.startsEmpty", { server }),
    };
  });
}

async function createAndProbe(
  store: SourceBackupDestination,
  ctx: LandContext,
  create: (
    createDestination: typeof import("../destinations/create").createDestination,
  ) => Promise<LandedDestination & { note: string | null }>,
): Promise<void> {
  const { createDestination } = await import("../destinations/create");
  const { testDestination } = await import("../destinations/probe");
  try {
    const { note, ...landed } = await create(createDestination);
    ctx.byName.set(store.name.toLowerCase(), landed);
    ctx.here.push(
      ...(await getDb()
        .select()
        .from(destTable)
        .where(eq(destTable.id, landed.id))),
    );
    let failure: string | null = null;
    try {
      const { report: probe } = await testDestination(landed.id);
      failure = probe.ok ? null : probe.error || reportText("reason.none");
    } catch (e) {
      failure = reason(e);
    }
    await ctx.report.add({
      sourceKind: "destination",
      sourceName: store.name,
      outcome: failure ? "manual" : "created",
      targetKind: "destination",
      targetId: landed.id,
      message: failure
        ? reportText("backups.noAnswer", {
            error: failure.replace(/\.$/, ""),
            kind: store.kind ?? "s3",
          })
        : note,
    });
  } catch (e) {
    await ctx.report.add({
      sourceKind: "destination",
      sourceName: store.name,
      outcome: "failed",
      targetKind: "destination",
      message: reportText("backups.destinationRefused", {
        name: store.name,
        error: reason(e),
      }),
    });
  }
}
