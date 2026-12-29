import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import {
  securityFindings,
  workloadImages,
} from "../db/schema/control-plane/security-updates";
import { inScope, isActionable } from "./fix-kind";
import { unitKey } from "./group";

export type Workload = typeof workloadImages.$inferSelect;
export type Finding = typeof securityFindings.$inferInsert;
type FindingKey = Pick<
  Finding,
  | "serverId"
  | "workloadId"
  | "service"
  | "vulnId"
  | "ecosystem"
  | "packageName"
  | "installedVersion"
>;
const fkey = (f: FindingKey) =>
  `${f.vulnId}\0${f.ecosystem}\0${f.packageName}\0${f.installedVersion}`;
export const findingPk = (f: FindingKey) =>
  and(
    eq(securityFindings.serverId, f.serverId),
    eq(securityFindings.workloadId, f.workloadId),
    eq(securityFindings.service, f.service),
    eq(securityFindings.vulnId, f.vulnId),
    eq(securityFindings.ecosystem, f.ecosystem),
    eq(securityFindings.packageName, f.packageName),
    eq(securityFindings.installedVersion, f.installedVersion),
  );

export async function persistFindings(
  wi: Workload,
  wanted: Finding[],
  failedVulns: ReadonlySet<string>,
  readable: boolean,
  stamp: string,
): Promise<{ found: number; fixed: number }> {
  const actionable = (f: Finding) =>
    isActionable({ ...f, location: f.location ?? "" });
  // Counted per update: one move closes every advisory on a package or an image.
  // A row out of today's scope was never counted, so dropping it is not a fix.
  const before = new Set<string>();
  const after = new Set<string>();
  const remaining = new Set<string>();
  await getDb().transaction(async (tx) => {
    const where = and(
      eq(securityFindings.serverId, wi.serverId),
      eq(securityFindings.workloadId, wi.workloadId),
      eq(securityFindings.service, wi.service),
    );
    const existing = new Map(
      (await tx.select().from(securityFindings).where(where)).map((f) => [
        fkey(f),
        f,
      ]),
    );
    const next = new Map(wanted.map((f) => [fkey(f), f]));
    // One alert per update: a new advisory on one already alerted stays quiet.
    const alerted = new Map<string, string>();
    for (const f of existing.values()) {
      if (actionable(f)) before.add(unitKey(f));
      if (f.alertedAt) alerted.set(unitKey(f), f.alertedAt);
    }
    for (const [k, f] of next) {
      remaining.add(unitKey(f));
      if (actionable(f)) after.add(unitKey(f));
      const old = existing.get(k);
      if (!old) {
        await tx
          .insert(securityFindings)
          .values({ ...f, alertedAt: alerted.get(unitKey(f)) ?? null });
        continue;
      }
      if (
        old.level !== f.level ||
        old.fix !== f.fix ||
        old.fixedVersion !== f.fixedVersion ||
        old.location !== f.location ||
        old.via !== (f.via ?? "") ||
        old.direct !== (f.direct ?? null)
      )
        await tx
          .update(securityFindings)
          .set({
            level: f.level,
            fix: f.fix,
            fixedVersion: f.fixedVersion,
            location: f.location,
            via: f.via ?? "",
            direct: f.direct ?? null,
          })
          .where(findingPk(f));
    }
    for (const [k, old] of existing) {
      if (next.has(k)) continue;
      if (failedVulns.has(old.vulnId) && inScope(old)) {
        remaining.add(unitKey(old));
        if (actionable(old)) after.add(unitKey(old));
        continue;
      }
      await tx.delete(securityFindings).where(findingPk(old));
    }
    await tx
      .update(workloadImages)
      .set({ checkedAt: stamp })
      .where(
        and(
          eq(workloadImages.serverId, wi.serverId),
          eq(workloadImages.workloadId, wi.workloadId),
          eq(workloadImages.service, wi.service),
        ),
      );
  });
  const found = [...after].filter((k) => !before.has(k)).length;
  // An image Deplo could not read says nothing about whether a flaw is gone.
  const fixed = readable
    ? [...before].filter((k) => !remaining.has(k)).length
    : 0;
  return { found, fixed };
}
