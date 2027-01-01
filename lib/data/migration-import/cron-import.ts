import "server-only";

import type { Note } from "../../migration/note";
import { sourceClient } from "../../migration/source";
import { type AddressRules, rehostPairs } from "./app-address-vars";
import type { SourceCredential } from "../../migration/source";
import type { CronTargetKind } from "../../types/cron";
import { insertCronJob, writeCronEnabled } from "../crons/job-crud";
import { reason, reportText } from "../../migration/report-text";

function renamedService(
  name: string | null | undefined,
  renames: Map<string, string>,
): string | null {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  return renames.get(trimmed.toLowerCase()) ?? trimmed;
}

// `scheduleType` is the source's kind for the workload: application, compose, or a database engine.
export async function importCrons(
  c: SourceCredential,
  scheduleType: string,
  sourceId: string,
  target: { kind: CronTargetKind; id: string },
  notes: Note[],
  opts: {
    serviceRenames?: Map<string, string>;
    cronEnabled?: boolean | null;
    paused?: boolean;
    address?: AddressRules;
  } = {},
): Promise<number> {
  const renames = opts.serviceRenames ?? new Map<string, string>();
  let landed = 0;
  for (const s of await sourceClient(c).listSchedules(scheduleType, sourceId)) {
    const command = (s.command ?? s.script ?? "").trim();
    if (!command) {
      notes.push(reportText("cron.noCommand", { job: s.name }));
      continue;
    }
    let env = s.env ?? undefined;
    const moved =
      env && opts.address
        ? rehostPairs(env, opts.address, { place: "cron", job: s.name })
        : null;
    if (moved) env = moved.pairs;
    try {
      await insertCronJob(target.kind, target.id, {
        ...s.native,
        name: s.name,
        schedule: s.cronExpression,
        command,
        service: renamedService(s.serviceName, renames),
        enabled: !opts.paused && s.enabled !== false,
        env,
      });
      landed++;
      if (moved) notes.push(...moved.notes);
    } catch (e) {
      notes.push(reportText("cron.refused", { job: s.name, error: reason(e) }));
    }
  }
  if (opts.cronEnabled !== true) return landed;
  try {
    await writeCronEnabled(target.kind, target.id, true);
  } catch (e) {
    notes.push(reportText("cron.off", { error: reason(e) }));
  }
  return landed;
}
