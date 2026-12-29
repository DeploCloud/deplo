import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { recordActivity } from "../data/activity";
import { getDb } from "../db/client";
import { apps } from "../db/schema/control-plane/apps";
import { databases } from "../db/schema/control-plane/databases";
import {
  securityFindings,
  workloadImages,
} from "../db/schema/control-plane/security-updates";
import { activityText, namedTarget } from "../i18n/activity-text";
import { dispatchAlert } from "../notify/dispatch";
import { localized } from "../notify/text";
import { isActionable } from "./fix-kind";
import { countUpdates } from "./group";
import { activeIgnores, ignoreKey } from "./ignored";
import { findingPk } from "./persist-findings";

export interface Subject {
  kind: "app" | "database";
  id: string;
  teamId: string;
  found: number;
  fixed: number;
}

async function subjectNames(subjects: { kind: string; id: string }[]) {
  const appIds = subjects.filter((s) => s.kind === "app").map((s) => s.id);
  const dbIds = subjects.filter((s) => s.kind === "database").map((s) => s.id);
  const db = getDb();
  const [a, d] = await Promise.all([
    appIds.length
      ? db
          .select({ id: apps.id, name: apps.name, slug: apps.slug })
          .from(apps)
          .where(inArray(apps.id, appIds))
      : [],
    dbIds.length
      ? db
          .select({ id: databases.id, name: databases.name })
          .from(databases)
          .where(inArray(databases.id, dbIds))
      : [],
  ]);
  const out = new Map<string, { name: string; path: string }>();
  for (const r of a)
    out.set(`app:${r.id}`, { name: r.name, path: `/apps/${r.slug}` });
  for (const r of d)
    out.set(`database:${r.id}`, {
      name: r.name,
      path: `/storage/databases/${r.id}`,
    });
  return out;
}

export async function recordSubjectActivity(
  subjects: Subject[],
): Promise<void> {
  const active = subjects.filter((s) => s.found || s.fixed);
  if (active.length === 0) return;
  const names = await subjectNames(active);
  for (const s of active) {
    const name = names.get(`${s.kind}:${s.id}`)?.name;
    if (!name) continue;
    const appId = s.kind === "app" ? s.id : null;
    const databaseId = s.kind === "database" ? s.id : null;
    if (s.found)
      await recordActivity(
        "security_update",
        activityText("security.updatesFound", {
          count: s.found,
          ...namedTarget(s.kind, name),
        }),
        "Deplo",
        appId,
        s.teamId,
        null,
        databaseId,
      );
    if (s.fixed)
      await recordActivity(
        "security_update",
        activityText("security.updatesFixed", {
          count: s.fixed,
          ...namedTarget(s.kind, name),
        }),
        "Deplo",
        appId,
        s.teamId,
        null,
        databaseId,
      );
  }
}

// One alert per app or database for qualifying findings it never alerted on; running workloads only.
export async function alertNewFindings(now: Date): Promise<void> {
  const db = getDb();
  const rows = await db
    .select({
      f: securityFindings,
      kind: workloadImages.kind,
      teamId: workloadImages.teamId,
      appId: workloadImages.appId,
      databaseId: workloadImages.databaseId,
    })
    .from(securityFindings)
    .innerJoin(
      workloadImages,
      and(
        eq(workloadImages.serverId, securityFindings.serverId),
        eq(workloadImages.workloadId, securityFindings.workloadId),
        eq(workloadImages.service, securityFindings.service),
      ),
    )
    .where(
      and(
        isNull(securityFindings.alertedAt),
        eq(workloadImages.running, true),
        inArray(workloadImages.kind, ["app", "database"]),
      ),
    );
  const ignores = await activeIgnores(
    {
      appIds: rows
        .filter((r) => r.kind === "app")
        .flatMap((r) => r.appId ?? []),
      databaseIds: rows
        .filter((r) => r.kind === "database")
        .flatMap((r) => r.databaseId ?? []),
    },
    now,
  );
  const due = new Map<
    string,
    {
      kind: string;
      id: string;
      teamId: string;
      findings: (typeof rows)[number]["f"][];
    }
  >();
  for (const r of rows) {
    if (!isActionable(r.f)) continue;
    const id = r.kind === "database" ? r.databaseId : r.appId;
    if (!id || ignores.has(ignoreKey(id, r.f.vulnId))) continue;
    const key = `${r.kind}:${id}`;
    const e = due.get(key) ?? {
      kind: r.kind,
      id,
      teamId: r.teamId,
      findings: [],
    };
    e.findings.push(r.f);
    due.set(key, e);
  }
  if (due.size === 0) return;
  const names = await subjectNames([...due.values()]);
  const stamp = now.toISOString();
  for (const [key, e] of due) {
    const n = names.get(key);
    if (n) {
      const { count, exploited } = countUpdates(
        e.findings.map((f) => ({ ...f, actionable: true })),
      );
      dispatchAlert({
        teamId: e.teamId,
        key: "security_update_available",
        ...localized((t) => ({
          title: t("security.updates.title", { count, name: n.name }),
          body: t("security.updates.body", { count, exploited }),
        })),
        path: n.path,
        appId: e.kind === "app" ? e.id : null,
      });
    }
    for (const f of e.findings)
      await db
        .update(securityFindings)
        .set({ alertedAt: stamp })
        .where(findingPk(f));
  }
}
