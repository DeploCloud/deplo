import "server-only";

import { eq, inArray } from "drizzle-orm";
import { getDb } from "../db/client";
import {
  kevCves,
  osvAffected,
  osvRanges,
} from "../db/schema/control-plane/security-updates";
import {
  osvAffectedRows,
  type OsvRecord,
  osvVuln,
  recordCve,
  recordSeverity,
} from "./osv";
import type { AffectedRange } from "./versions";

export type CachedAffected = typeof osvAffected.$inferSelect & {
  ranges: AffectedRange[];
};

const FETCH_CONCURRENCY = 6;

export function chunks<T>(xs: T[], n = 1000): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

async function pool<T>(xs: T[], n: number, run: (x: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, xs.length) }, async () => {
      while (next < xs.length) await run(xs[next++]);
    }),
  );
}

// Re-read the OSV records whose `modified` moved; returns the ids that could not be read.
export async function refreshVulnCache(
  hits: Map<string, string>,
  now: string,
): Promise<Set<string>> {
  const db = getDb();
  const ids = [...hits.keys()];
  const known = new Map<string, string>();
  for (const part of chunks(ids)) {
    const rows = await db
      .selectDistinct({
        vulnId: osvAffected.vulnId,
        modified: osvAffected.modified,
      })
      .from(osvAffected)
      .where(inArray(osvAffected.vulnId, part));
    for (const r of rows) known.set(r.vulnId, r.modified);
  }
  const stale = ids.filter((id) => known.get(id) !== hits.get(id));
  const failed = new Set<string>();
  const cveSeverity = new Map<string, Promise<OsvRecord | null>>();
  await pool(stale, FETCH_CONCURRENCY, async (id) => {
    try {
      const rec = await osvVuln(id);
      let rows = rec ? osvAffectedRows(rec) : [];
      const cve = rec ? recordCve(rec) : null;
      if (rec && cve && cve !== rec.id && !recordSeverity(rec).severity) {
        if (!cveSeverity.has(cve))
          cveSeverity.set(
            cve,
            osvVuln(cve).catch(() => null),
          );
        const cveRec = await cveSeverity.get(cve);
        if (cveRec) rows = osvAffectedRows(rec, recordSeverity(cveRec));
      }
      await db.transaction(async (tx) => {
        await tx.delete(osvAffected).where(eq(osvAffected.vulnId, id));
        if (rows.length)
          await tx.insert(osvAffected).values(
            rows.map((r) => ({
              vulnId: r.vulnId,
              ecosystem: r.ecosystem,
              name: r.name,
              cve: r.cve,
              severity: r.severity,
              cvssTenths: r.cvssTenths,
              conditional: r.conditional,
              summary: r.summary,
              modified: r.modified,
              fetchedAt: now,
            })),
          );
        const ranges = rows.flatMap((r) =>
          r.ranges.map((g, seq) => ({
            vulnId: r.vulnId,
            ecosystem: r.ecosystem,
            name: r.name,
            seq,
            ...g,
          })),
        );
        for (const part of chunks(ranges))
          await tx.insert(osvRanges).values(part);
      });
    } catch {
      failed.add(id);
    }
  });
  return failed;
}

export async function cachedAffected(
  ids: string[],
): Promise<Map<string, CachedAffected[]>> {
  const out = new Map<string, CachedAffected[]>();
  for (const part of chunks(ids)) {
    const db = getDb();
    const [rows, ranges] = await Promise.all([
      db.select().from(osvAffected).where(inArray(osvAffected.vulnId, part)),
      db
        .select()
        .from(osvRanges)
        .where(inArray(osvRanges.vulnId, part))
        .orderBy(osvRanges.seq),
    ]);
    const byPkg = new Map<string, AffectedRange[]>();
    for (const g of ranges) {
      const k = `${g.vulnId}\0${g.ecosystem}\0${g.name}`;
      byPkg.set(k, [
        ...(byPkg.get(k) ?? []),
        {
          introduced: g.introduced,
          fixed: g.fixed,
          lastAffected: g.lastAffected,
        },
      ]);
    }
    for (const r of rows)
      out.set(r.vulnId, [
        ...(out.get(r.vulnId) ?? []),
        {
          ...r,
          ranges: byPkg.get(`${r.vulnId}\0${r.ecosystem}\0${r.name}`) ?? [],
        },
      ]);
  }
  return out;
}

// Replace CISA's known-exploited list in one go.
export async function storeKev(ids: string[]): Promise<void> {
  await getDb().transaction(async (tx) => {
    await tx.delete(kevCves);
    for (const part of chunks([...new Set(ids)], 1000))
      await tx.insert(kevCves).values(part.map((cveId) => ({ cveId })));
  });
}
