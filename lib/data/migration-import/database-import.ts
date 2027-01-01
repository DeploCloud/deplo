import "server-only";

import { blocker, isBlocking, noteText, type Note } from "../../migration/note";
import { and, eq, isNull, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  migrationRunDbHosts as dbHostsTable,
  migrationRunItems as itemsTable,
} from "../../db/schema/control-plane/migration";
import { requireActiveTeamId } from "../../membership";
import { sourceClient } from "../../migration/source";
import type { SourceCredential } from "../../migration/source";
import type { SourceDbKind } from "../../migration/model";
import type { SourceDatabase } from "../../migration/model";
import { mapResources } from "../../migration/map/app-settings";
import { mapDatabase } from "../../migration/map/databases";
import { databaseHostClash, hostNameClaims } from "../host-name-claims";
import { databaseSlug } from "../databases/validate";
import { setDatabaseMounts } from "../databases/mounts";
import { createDatabase } from "../databases/provision";
import { generateAvailableDbPort } from "../databases/server-ports";
import {
  forgetSourceStopped,
  recordSourceStopped,
} from "../migration-data/source-cutover";
import { importCrons } from "./cron-import";
import type { Report } from "./run-report";
import type { SourceService } from "./source-tree";
import { landSourceBackups, type LandedDestinations } from "./source-backups";
import { pausedNote } from "./live-copy-schedules";
import { lines, reason, reportText } from "../../migration/report-text";

/** The database an earlier import made of this very service here: it may have had to take another name. */
export async function importedDatabase(
  teamId: string,
  sourceId: string,
  environmentId: string | null,
): Promise<{ id: string } | undefined> {
  const [row] = await getDb()
    .select({ id: databasesTable.id })
    .from(itemsTable)
    .innerJoin(databasesTable, eq(databasesTable.id, itemsTable.targetId))
    .where(
      and(
        eq(itemsTable.sourceId, sourceId),
        eq(itemsTable.targetKind, "database"),
        eq(itemsTable.outcome, "created"),
        eq(databasesTable.teamId, teamId),
        environmentId
          ? eq(databasesTable.environmentId, environmentId)
          : isNull(databasesTable.environmentId),
      ),
    )
    .limit(1);
  return row;
}

export async function importDatabaseService(
  c: SourceCredential,
  svc: SourceService,
  row: SourceDatabase,
  name: string,
  opts: {
    serverId: string | undefined;
    environmentId: string | null;
    exposedPort?: number | null;
    mayExposePorts: boolean;
    sourceIsTargetHost: boolean;
    projectName?: string;
    dbHosts: Map<string, string>;
    destinations?: LandedDestinations;
    liveCopy?: boolean;
  },
  report: Report,
): Promise<void> {
  const paused = { paused: opts.liveCopy };
  const { serverId } = opts;
  const mapped = mapDatabase(svc.kind as SourceDbKind, { ...row, name });
  const notes: Note[] = [...(row.platformNotes ?? []), ...mapped.notes];
  if (!mapped.value) {
    await report.add({
      sourceKind: svc.kind,
      sourceId: svc.id,
      sourceName: name,
      outcome: "unsupported",
      targetKind: "database",
      message:
        lines(...notes.map(noteText)) ||
        reportText("database.engineMissing", { name, engine: svc.kind }),
    });
    return;
  }
  const spec = mapped.value;

  const teamId = await requireActiveTeamId();
  const taken = async (candidate: string) =>
    (
      await getDb()
        .select({
          id: databasesTable.id,
          environmentId: databasesTable.environmentId,
        })
        .from(databasesTable)
        .where(
          and(
            eq(databasesTable.teamId, teamId),
            sql`lower(${databasesTable.name}) = ${candidate.trim().toLowerCase()}`,
          ),
        )
    )[0];
  const clash = await taken(spec.name);
  const here =
    clash?.environmentId === opts.environmentId
      ? clash
      : await importedDatabase(teamId, svc.id, opts.environmentId);
  if (here) {
    const extra: Note[] = [];
    const schedules = await landSourceBackups(
      row.backups,
      opts.destinations,
      { kind: "database", id: here.id, name: spec.name },
      extra,
      row.backupRuns,
      paused,
    );
    const pausedLine = opts.liveCopy ? pausedNote(name, { schedules }) : null;
    if (pausedLine) extra.push(pausedLine);
    await report.add({
      sourceKind: svc.kind,
      sourceId: svc.id,
      sourceName: name,
      outcome: "skipped",
      targetKind: "database",
      targetId: here.id,
      message: lines(
        reportText("here.database"),
        ...extra.filter((n) => !isBlocking(n)).map(noteText),
      ),
    });
    await report.notes(
      svc.kind,
      name,
      extra.filter(isBlocking),
      { kind: "database", id: here.id },
      svc.id,
    );
    return;
  }
  const claims = await hostNameClaims();
  // Another team's database counts too: on one server both would be one stack. No server yet means any.
  const hostTaken = (candidate: string) =>
    (serverId ? [serverId] : ["", ...claims.databases.map((d) => d.serverId)])
      .map((id) => ({ id, name: "" }))
      .some((on) =>
        databaseHostClash(`db-${databaseSlug(candidate)}`, on, claims),
      );
  if (clash || hostTaken(spec.name)) {
    const suffix =
      (opts.projectName ?? "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "2";
    const base = `${spec.name.trim()}-${suffix}`;
    let candidate = base;
    for (let n = 2; (await taken(candidate)) || hostTaken(candidate); n++)
      candidate = `${base}-${n}`;
    notes.push(
      clash
        ? reportText("database.nameInTeam", {
            name: spec.name,
            newName: candidate,
          })
        : reportText("database.nameOnServer", {
            name: spec.name,
            newName: candidate,
          }),
    );
    spec.name = candidate;
  }

  const base = {
    name: spec.name,
    type: spec.type,
    version: spec.version,
    serverId,
    environmentId: opts.environmentId,
    username: spec.username ?? undefined,
    dbName: spec.dbName ?? undefined,
    customImage: spec.customImage,
  };
  const withPassword = {
    ...base,
    password: spec.password ?? undefined,
    // Another platform's random token is not a password a person chose, so the account policy stays off it.
    passwordIsGenerated: true,
  };

  const sourcePort = spec.exposedPort ?? null;
  const chosenPort =
    opts.exposedPort !== undefined ? opts.exposedPort : sourcePort;
  if (!opts.mayExposePorts && chosenPort != null)
    notes.push(reportText("database.portNoPermission", { port: chosenPort }));
  else if (chosenPort == null && sourcePort != null)
    notes.push(reportText("database.portLeftOut", { port: sourcePort }));
  let publishPort = opts.mayExposePorts ? chosenPort : null;
  const withPort =
    publishPort != null
      ? { exposedPublicly: true, exposedPort: publishPort }
      : {};

  const portNote = (why: string) =>
    opts.liveCopy
      ? reportText("database.noFreePort", { port: publishPort! })
      : reportText("database.portRefused", { port: publishPort!, error: why });

  let firstError = "";
  const attempt = async (payload: Parameters<typeof createDatabase>[0]) => {
    try {
      return await createDatabase(payload, { imported: true });
    } catch (e) {
      if (!firstError) firstError = reason(e);
      return null;
    }
  };

  let created = await attempt({ ...withPassword, ...withPort });

  // A live copy never stops the original: its port clash lands the copy on a free one.
  if (!created && publishPort != null && opts.liveCopy) {
    const free = await generateAvailableDbPort({ serverId }).catch(() => null);
    if (free != null) {
      const moved = { exposedPublicly: true, exposedPort: free };
      created = await attempt({ ...withPassword, ...moved });
      if (created) publishPort = free;
    }
  }

  let stoppedThere = false;
  if (
    !created &&
    publishPort != null &&
    opts.sourceIsTargetHost &&
    !opts.liveCopy
  ) {
    stoppedThere = true;
    try {
      if (report.id) await recordSourceStopped(report.id, svc.id, svc.kind);
      await sourceClient(c).stopService(svc.kind, svc.id);
      created = await attempt({ ...withPassword, ...withPort });
    } catch {}
  }

  if (!created && publishPort != null) {
    created = await attempt(withPassword);
    if (created) notes.push(portNote(firstError));
  }
  if (!created) {
    created = await attempt(base);
    if (created) {
      if (publishPort != null) notes.push(portNote(firstError));
      notes.push(
        blocker(reportText("database.newPassword", { error: firstError })),
      );
    }
  }
  if (!created) {
    let message = reportText("database.refused", { error: firstError });
    if (stoppedThere)
      try {
        await sourceClient(c).startService(svc.kind, svc.id);
        if (report.id) await forgetSourceStopped(report.id, svc.id);
      } catch {
        message = lines(message, reportText("database.startThere", { name }));
      }
    await report.add({
      sourceKind: svc.kind,
      sourceId: svc.id,
      sourceName: name,
      outcome: "failed",
      targetKind: "database",
      message,
    });
    return;
  }

  // Before its settings: a restart in between must still find it, and undo it.
  await report.add({
    sourceKind: svc.kind,
    sourceId: svc.id,
    sourceName: name,
    outcome: "created",
    targetKind: "database",
    targetId: created.id,
  });

  for (const from of [row.appName, svc.id])
    if (from?.trim()) {
      opts.dbHosts.set(from.trim(), created.host);
      if (report.id)
        await getDb()
          .insert(dbHostsTable)
          .values({
            runId: report.id,
            sourceHost: from.trim(),
            targetHost: created.host,
            environmentId: opts.environmentId,
          })
          .onConflictDoUpdate({
            target: [dbHostsTable.runId, dbHostsTable.sourceHost],
            set: {
              targetHost: created.host,
              environmentId: opts.environmentId,
            },
          });
    }

  if (spec.command) {
    try {
      const { updateDatabaseImage } = await import("../databases/settings");
      await updateDatabaseImage(created.id, { customCommand: spec.command });
    } catch (e) {
      notes.push(reportText("database.commandRefused", { error: reason(e) }));
    }
  }
  const dbResources = row.nativeResources
    ? { value: row.nativeResources, notes: [] }
    : mapResources(row);
  notes.push(...dbResources.notes);
  if (dbResources.value) {
    try {
      const { updateDatabaseResources } = await import("../databases/settings");
      await updateDatabaseResources(created.id, dbResources.value);
    } catch (e) {
      notes.push(reportText("settings.limits", { error: reason(e) }));
    }
  }

  if (spec.mounts.length > 0) {
    try {
      await setDatabaseMounts(created.id, spec.mounts);
    } catch (e) {
      notes.push(reportText("database.filesRefused", { error: reason(e) }));
    }
  }

  const schedules = await landSourceBackups(
    row.backups,
    opts.destinations,
    { kind: "database", id: created.id, name: spec.name },
    notes,
    row.backupRuns,
    paused,
  );

  const crons = await importCrons(
    c,
    svc.kind,
    svc.id,
    { kind: "database", id: created.id },
    notes,
    { cronEnabled: row.cronEnabled, ...paused },
  );
  const pausedLine = opts.liveCopy
    ? pausedNote(name, { crons, schedules })
    : null;
  if (pausedLine) notes.push(pausedLine);

  if (publishPort != null && sourcePort != null && publishPort !== sourcePort)
    notes.push(
      reportText("database.portMoved", {
        port: publishPort,
        oldPort: sourcePort,
      }),
    );

  const oldHost = row.appName ?? svc.id;
  if (oldHost !== created.host)
    notes.push(reportText("database.renamed", { host: created.host, oldHost }));
  notes.push(reportText("database.emptyUntilCopy"));
  await report.notes(
    svc.kind,
    name,
    notes,
    { kind: "database", id: created.id },
    svc.id,
  );
}
