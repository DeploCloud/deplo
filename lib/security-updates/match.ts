import "server-only";

import { eq, inArray, isNull } from "drizzle-orm";

import { getDb } from "../db/client";
import { appStoreInstalls } from "../db/schema/control-plane/app-store";
import { appBuild } from "../db/schema/control-plane/apps";
import {
  imageInventories,
  imageInventoryPackages,
  kevCves,
  workloadImages,
} from "../db/schema/control-plane/security-updates";
import {
  isDistroEcosystem,
  osvQueryFor,
  versionFromImageTag,
  type OsvQuery,
} from "./ecosystem";
import {
  builtByDeplo,
  fixKind,
  inScope,
  isActionable,
  levelOf,
  type FixKind,
} from "./fix-kind";
import { FIX_RANK } from "./group";
import { affectedFor, osvQueryBatch, type OsvHit, type Severity } from "./osv";
import { affects, fixedFor } from "./versions";
import {
  alertNewFindings,
  recordSubjectActivity,
  type Subject,
} from "./announce";
import {
  type Finding,
  persistFindings,
  type Workload,
} from "./persist-findings";
import {
  cachedAffected,
  type CachedAffected,
  chunks,
  refreshVulnCache,
} from "./vuln-cache";
import { candidateTarget } from "./newer-build";

const qkey = (q: OsvQuery) => `${q.ecosystem}\0${q.name}\0${q.version}`;

interface MatchResult {
  workloads: number;
  findings: number;
}

// Match the package lists of the workloads in scope against OSV and store their open findings.
// Throws OsvUnavailableError when OSV cannot be queried: nothing is changed then.
export async function matchWorkloads(
  scope: "full" | "light",
  now: Date,
): Promise<MatchResult> {
  const db = getDb();
  const stamp = now.toISOString();
  const rows = await db
    .select({
      wi: workloadImages,
      inv: imageInventories,
      builder: appBuild.buildMethod,
      storeApp: appStoreInstalls.appId,
    })
    .from(workloadImages)
    .innerJoin(
      imageInventories,
      eq(imageInventories.imageId, workloadImages.imageId),
    )
    .leftJoin(appBuild, eq(appBuild.appId, workloadImages.appId))
    .leftJoin(
      appStoreInstalls,
      eq(appStoreInstalls.appId, workloadImages.appId),
    )
    .where(scope === "full" ? undefined : isNull(workloadImages.checkedAt));
  if (rows.length === 0) return { workloads: 0, findings: 0 };

  const okImages = [
    ...new Set(
      rows.filter((r) => r.inv.status === "ok").map((r) => r.inv.imageId),
    ),
  ];
  const packages = new Map<
    string,
    (typeof imageInventoryPackages.$inferSelect)[]
  >();
  for (const part of chunks(okImages, 200)) {
    const pk = await db
      .select()
      .from(imageInventoryPackages)
      .where(inArray(imageInventoryPackages.imageId, part));
    for (const p of pk)
      packages.set(p.imageId, [...(packages.get(p.imageId) ?? []), p]);
  }
  // An agent that marks direct packages marks at least one in an app it could read.
  const directKnown = new Set(
    rows
      .filter(
        (r) =>
          r.inv.directRead &&
          packages.get(r.inv.imageId)?.some((p) => p.direct),
      )
      .map((r) => r.inv.imageId),
  );
  const distro = new Map(
    rows.map((r) => [
      r.inv.imageId,
      { id: r.inv.distroId, version: r.inv.distroVersion },
    ]),
  );
  const vendorRef = new Map(
    rows
      .filter((r) => !builtByDeplo(r.wi.imageRef))
      .map((r) => [r.inv.imageId, r.wi.imageRef]),
  );
  const queries = new Map<string, OsvQuery>();
  const perImage = new Map<
    string,
    { pkg: typeof imageInventoryPackages.$inferSelect; q: OsvQuery }[]
  >();
  for (const [imageId, pkgs] of packages) {
    const list: {
      pkg: typeof imageInventoryPackages.$inferSelect;
      q: OsvQuery;
    }[] = [];
    for (const pkg of pkgs) {
      const ref = vendorRef.get(imageId);
      const q = osvQueryFor(
        ref ? versionFromImageTag(pkg.purl, ref) : pkg.purl,
        distro.get(imageId) ?? { id: "", version: "" },
      );
      // A system package is never the team's (ADR-0038): OSV never hears of it.
      if (!q || isDistroEcosystem(q.ecosystem)) continue;
      queries.set(qkey(q), q);
      list.push({ pkg, q });
    }
    perImage.set(imageId, list);
  }

  const candidates = await candidatePackages(rows.map((r) => r.wi));

  const qs = [...queries.values()];
  const results = await osvQueryBatch(qs);
  const hitsByQuery = new Map<string, OsvHit[]>();
  const hitModified = new Map<string, string>();
  qs.forEach((q, i) => {
    hitsByQuery.set(qkey(q), results[i]);
    for (const h of results[i]) hitModified.set(h.id, h.modified);
  });
  const failedVulns = await refreshVulnCache(hitModified, stamp);
  const affected = await cachedAffected([...hitModified.keys()]);
  const kev = new Set((await db.select().from(kevCves)).map((k) => k.cveId));

  const subjects = new Map<string, Subject>();
  let total = 0;
  for (const { wi, inv, builder, storeApp } of rows) {
    const wanted =
      inv.status === "ok"
        ? findingsFor(
            wi,
            inv,
            { builder, storeManaged: storeApp !== null },
            perImage.get(inv.imageId) ?? [],
            hitsByQuery,
            affected,
            kev,
            stamp,
            candidates.get(`${wi.serverId}\0${wi.workloadId}\0${wi.service}`) ??
              null,
            directKnown.has(inv.imageId),
          )
        : [];
    const diff = await persistFindings(
      wi,
      wanted,
      failedVulns,
      inv.status === "ok",
      stamp,
    );
    total += wanted.length;
    if (wi.kind === "preview") continue;
    const id = wi.kind === "database" ? wi.databaseId : wi.appId;
    if (!id) continue;
    const key = `${wi.kind}:${id}`;
    const s = subjects.get(key) ?? {
      kind: wi.kind as Subject["kind"],
      id,
      teamId: wi.teamId,
      found: 0,
      fixed: 0,
    };
    s.found += diff.found;
    s.fixed += diff.fixed;
    subjects.set(key, s);
  }

  await recordSubjectActivity([...subjects.values()]);
  await alertNewFindings(now);
  return { workloads: rows.length, findings: total };
}

function findingsFor(
  wi: Workload,
  inv: typeof imageInventories.$inferSelect,
  app: { builder: string | null; storeManaged: boolean },
  pkgs: { pkg: typeof imageInventoryPackages.$inferSelect; q: OsvQuery }[],
  hitsByQuery: Map<string, OsvHit[]>,
  affected: Map<string, CachedAffected[]>,
  kev: ReadonlySet<string>,
  stamp: string,
  // The newer build's versions per package, once read; null until then.
  candidate: Map<string, string[]> | null,
  directKnown: boolean,
): Finding[] {
  // One finding per package and CVE: distros publish the same flaw under several ids.
  const best = new Map<string, { f: Finding; actionable: boolean }>();
  for (const { pkg, q } of pkgs) {
    for (const hit of hitsByQuery.get(qkey(q)) ?? []) {
      const a = affectedFor(affected.get(hit.id) ?? [], q.ecosystem, q.name);
      if (!a) continue;
      const level = levelOf(
        a.severity as Severity | null,
        a.cve,
        kev,
        a.conditional,
      );
      if (!level) continue;
      const fixedVersion = fixedFor(a.ranges, q.version);
      const later = candidate?.get(`${q.ecosystem}\0${q.name}`) ?? [];
      const verdict = !candidate
        ? "unread"
        : later.includes(q.version) || later.some((v) => affects(a.ranges, v))
          ? "vulnerable"
          : "fixed";
      const fix = fixKind({
        imageRef: wi.imageRef,
        ...app,
        ecosystem: q.ecosystem,
        location: pkg.location,
        workingDir: inv.workingDir,
        fixedVersion,
        repoDigest: wi.repoDigest,
        registryStatus: wi.registryStatus,
        registryDigest: wi.registryDigest,
        newerTag: wi.newerTag,
        candidate: verdict,
        buildOnly: pkg.buildOnly,
        database: wi.kind === "database",
      });
      const f = {
        serverId: wi.serverId,
        workloadId: wi.workloadId,
        service: wi.service,
        vulnId: hit.id,
        ecosystem: q.ecosystem,
        packageName: q.name,
        installedVersion: q.version,
        fixedVersion,
        location: pkg.location,
        via: pkg.via,
        direct: directKnown ? pkg.direct : null,
        level,
        fix,
        firstSeenAt: stamp,
      };
      if (!inScope(f)) continue;
      const entry = { f, actionable: isActionable(f) };
      const key = `${q.ecosystem}\0${q.name}\0${q.version}\0${a.cve ?? hit.id}`;
      const prev = best.get(key);
      if (!prev || better(entry, prev)) best.set(key, entry);
    }
  }
  return [...best.values()].map((e) => e.f);
}

// The packages of the newer build read for each workload whose newer build is still that one.
async function candidatePackages(
  workloads: Workload[],
): Promise<Map<string, Map<string, string[]>>> {
  const byImage = new Map<string, string[]>();
  for (const w of workloads) {
    const target = candidateTarget(w);
    if (!target || w.candidateRef !== target || w.candidateStatus !== "ok")
      continue;
    if (!w.candidateImageId) continue;
    const key = `${w.serverId}\0${w.workloadId}\0${w.service}`;
    byImage.set(w.candidateImageId, [
      ...(byImage.get(w.candidateImageId) ?? []),
      key,
    ]);
  }
  const out = new Map<string, Map<string, string[]>>();
  if (byImage.size === 0) return out;
  const pkgs = await getDb()
    .select()
    .from(imageInventoryPackages)
    .where(inArray(imageInventoryPackages.imageId, [...byImage.keys()]));
  const versions = new Map<string, Map<string, string[]>>();
  for (const p of pkgs) {
    const q = osvQueryFor(p.purl, { id: "", version: "" });
    if (!q) continue;
    const m = versions.get(p.imageId) ?? new Map<string, string[]>();
    const k = `${q.ecosystem}\0${q.name}`;
    m.set(k, [...(m.get(k) ?? []), q.version]);
    versions.set(p.imageId, m);
  }
  for (const [imageId, keys] of byImage)
    for (const key of keys) out.set(key, versions.get(imageId) ?? new Map());
  return out;
}
type Ranked = { f: Finding; actionable: boolean };
function better(a: Ranked, b: Ranked) {
  if (a.actionable !== b.actionable) return a.actionable;
  const r = FIX_RANK[a.f.fix as FixKind] - FIX_RANK[b.f.fix as FixKind];
  return r !== 0 ? r < 0 : a.f.vulnId < b.f.vulnId;
}
