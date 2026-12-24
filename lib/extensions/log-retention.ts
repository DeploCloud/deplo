import "server-only";

import { sql } from "drizzle-orm";

import { getDb } from "../db/client";
import { resultRows } from "../data/deplo-move/rekey";
import { dispatchInstanceAlert } from "../notify/dispatch";
import { localized } from "../notify/text";

const DAY_MS = 24 * 60 * 60 * 1000;
export const SUPERFICIAL_KEEP_DAYS = 14;
// Fixed by the operator (2026-12-24): runs and decisions together.
export const LOG_CAP_BYTES = 1024 ** 3;
const BATCH = 500;

// The rows' own bytes: Postgres keeps a table's files at their size after a delete.
async function logBytes(): Promise<number> {
  const [row] = resultRows<{ bytes: string }>(
    await getDb().execute(sql`
      select (
        (select coalesce(sum(pg_column_size(d.*)), 0) from extension_decisions d) +
        (select coalesce(sum(pg_column_size(r.*)), 0) from extension_runs r)
      )::text as bytes`),
  );
  return Number(row?.bytes ?? 0);
}

// Oldest first; with a cutoff, only rows past it. Returns the bytes freed, 0 once there is nothing left.
async function dropSuperficial(before?: string): Promise<number> {
  const rows = resultRows<{ bytes: number }>(
    await getDb().execute(sql`
      delete from extension_decisions where id in (
        select id from extension_decisions
        where superficial ${before ? sql`and created_at < ${before}` : sql``}
        order by created_at limit ${BATCH})
      returning pg_column_size(extension_decisions.*)::int as bytes`),
  );
  return rows.reduce((sum, r) => sum + Number(r.bytes), 0);
}

/** Architecture §8: superficial rows go after 14 days, sooner over the cap; important ones never. */
export async function sweepExtensionLog(
  now = new Date(),
  cap = LOG_CAP_BYTES,
): Promise<void> {
  const cutoff = new Date(
    now.getTime() - SUPERFICIAL_KEEP_DAYS * DAY_MS,
  ).toISOString();
  while ((await dropSuperficial(cutoff)) > 0);
  // A run left with no decision after 14 days has nothing to show, failed or not.
  await getDb().execute(sql`
    delete from extension_runs r
    where r.started_at < ${cutoff}
      and not exists (select 1 from extension_decisions d where d.run_id = r.id)`);

  let bytes = await logBytes();
  while (bytes > cap) {
    const freed = await dropSuperficial();
    if (freed === 0) break;
    bytes -= freed;
  }
  if (bytes > cap)
    dispatchInstanceAlert({
      key: "extension_log_full",
      dedupe: { id: "instance", state: "full" },
      ...localized((t) => ({
        title: t("extensions.logFull.title"),
        body: t("extensions.logFull.body"),
      })),
      path: "/settings/platform?tab=extensions",
    });
}
