import "server-only";

import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  clusterImageCopies,
  clusterMembers as clusterMembersTable,
  failoverBundlePushes,
} from "../../db/schema/control-plane/clusters";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { decryptSecretOrThrow } from "../../crypto";
import { deployments as deploymentsTable } from "../../db/schema/control-plane/deployments";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { nowIso } from "../../ids";
import {
  copyClusterImage,
  expectClusterImage,
  holdFailoverImages,
} from "../../infra/agent-client/cluster-host";
import { requireActiveTeamId } from "../../membership";
import type { ClusterImageProgress } from "../../types/cluster";
import {
  CLUSTER_FAILOVER_IMAGES_CAPABILITY,
  CLUSTER_REGISTRY_IMAGES_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { instanceFrozen } from "../deplo-move/freeze";
import { serversReporting } from "../servers/agent-capabilities";
import { withKeyedLock } from "../keyed-mutex";
import { fingerprintOf } from "./relay";

/** Releases of an App each member keeps: the current one and the one before, for rollback. */
export const IMAGE_RELEASES_KEPT = 2;

type Member = { serverId: string; arch: string };

/** A release Deplo built itself; a pulled image comes from its registry on any member and needs no copy. */
export function isBuiltImage(ref: string): boolean {
  return ref.startsWith("deplo/");
}

const inFlight = new Set<string>();

async function members(clusterId: string): Promise<Member[]> {
  const rows = await getDb()
    .select({
      serverId: clusterMembersTable.serverId,
      arch: serversTable.hostArch,
      emptying: clusterMembersTable.emptyingSince,
    })
    .from(clusterMembersTable)
    .innerJoin(serversTable, eq(serversTable.id, clusterMembersTable.serverId))
    .where(eq(clusterMembersTable.clusterId, clusterId))
    .orderBy(
      asc(clusterMembersTable.joinedAt),
      asc(clusterMembersTable.serverId),
    );
  return rows
    .filter((r) => !r.emptying)
    .map((r) => ({ serverId: r.serverId, arch: r.arch }));
}

async function setCopy(
  appId: string,
  imageRef: string,
  serverId: string,
  state: "copying" | "held" | "failed",
  error = "",
  current = false,
): Promise<void> {
  const now = nowIso();
  await getDb()
    .insert(clusterImageCopies)
    .values({
      appId,
      imageRef,
      serverId,
      state,
      error,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        clusterImageCopies.appId,
        clusterImageCopies.imageRef,
        clusterImageCopies.serverId,
      ],
      set: {
        state,
        error,
        updatedAt: now,
        ...(current ? { createdAt: now } : {}),
      },
    });
}

async function forget(
  appId: string,
  serverId: string,
  imageRefs: string[],
): Promise<void> {
  if (imageRefs.length === 0) return;
  await getDb()
    .delete(clusterImageCopies)
    .where(
      and(
        eq(clusterImageCopies.appId, appId),
        eq(clusterImageCopies.serverId, serverId),
        inArray(clusterImageCopies.imageRef, imageRefs),
      ),
    );
}

/** The source keeps its own releases by the usual cleanup; the record follows the same last-two rule, per image. */
async function trimReleases(appId: string, serverId: string): Promise<void> {
  const rows = await getDb()
    .select({ ref: clusterImageCopies.imageRef })
    .from(clusterImageCopies)
    .where(
      and(
        eq(clusterImageCopies.appId, appId),
        eq(clusterImageCopies.serverId, serverId),
      ),
    )
    .orderBy(
      desc(clusterImageCopies.createdAt),
      desc(clusterImageCopies.imageRef),
    );
  // A stack's release is one image per built service, each its own repository, as the server agent counts them.
  const seen = new Map<string, number>();
  const gone = rows
    .map((r) => r.ref)
    .filter((ref) => {
      const repo = ref.slice(0, ref.lastIndexOf(":"));
      const n = (seen.get(repo) ?? 0) + 1;
      seen.set(repo, n);
      return n > IMAGE_RELEASES_KEPT;
    });
  await forget(appId, serverId, gone);
}

function message(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  return text.replace(/\s+/g, " ").slice(0, 300);
}

/**
 * Copies one release from the server that holds it to every other member of its architecture, one at a time, and
 * records who holds it. A failure is recorded against that member and never stops the others.
 */
export async function copyReleaseToMembers(
  appId: string,
  imageRef: string,
  sourceServerId: string,
  // A deploy waits only for the members it is about to start replicas on; the rest follow in the background.
  only?: readonly string[],
): Promise<void> {
  // The same release asked for twice is one copy; a newer one waits its turn behind the lock.
  const flight = `${appId} ${imageRef} ${only ? [...only].sort().join() : "*"}`;
  if (inFlight.has(flight)) return;
  inFlight.add(flight);
  try {
    await withKeyedLock(`cluster-images:${appId}`, async () => {
      if (await instanceFrozen()) return;
      const app = (
        await getDb()
          .select({ clusterId: appsTable.clusterId })
          .from(appsTable)
          .where(eq(appsTable.id, appId))
          .limit(1)
      )[0];
      if (!app?.clusterId) return;
      const all = await members(app.clusterId);
      const source = all.find((m) => m.serverId === sourceServerId);
      // An unknown architecture is never assumed to match another.
      if (!source || !source.arch) return;
      const targets = all.filter(
        (m) =>
          m.serverId !== source.serverId &&
          m.arch === source.arch &&
          (!only || only.includes(m.serverId)),
      );
      // The release a deploy just made (or rolled back to) is the newest, whatever its first copy date.
      await setCopy(appId, imageRef, source.serverId, "held", "", true);
      await trimReleases(appId, source.serverId);
      const have = new Set(
        (
          await getDb()
            .select({ serverId: clusterImageCopies.serverId })
            .from(clusterImageCopies)
            .where(
              and(
                eq(clusterImageCopies.appId, appId),
                eq(clusterImageCopies.imageRef, imageRef),
                eq(clusterImageCopies.state, "held"),
              ),
            )
        ).map((r) => r.serverId),
      );
      const todo = targets.filter((t) => !have.has(t.serverId));
      for (const t of todo)
        await setCopy(appId, imageRef, t.serverId, "copying");
      const from = await fingerprintOf(source.serverId);
      for (const t of todo) {
        if (await instanceFrozen()) return;
        try {
          const fingerprint = await fingerprintOf(t.serverId);
          if (!fingerprint || !from)
            throw new Error("This server has no certificate yet.");
          await expectClusterImage(
            t.serverId,
            imageRef,
            from,
            IMAGE_RELEASES_KEPT,
          );
          const r = await copyClusterImage(
            source.serverId,
            imageRef,
            fingerprint,
            IMAGE_RELEASES_KEPT,
          );
          await forget(appId, t.serverId, r.pruned);
          await setCopy(appId, imageRef, t.serverId, "held");
        } catch (e) {
          console.warn(
            `[cluster-images] ${appId} ${imageRef} -> ${t.serverId}: ${message(e)}`,
          );
          await setCopy(appId, imageRef, t.serverId, "failed", message(e));
        }
      }
    });
  } finally {
    inFlight.delete(flight);
  }
}

/**
 * The deploy's tail for a cluster App: copy the release it just built to the other members, in the background.
 * Off the deploy's lane on purpose and never throws, since the deploy already succeeded.
 */
export function copyImageAfterDeploy(depId: string, serverId: string): void {
  void (async () => {
    if (await instanceFrozen()) return;
    const dep = (
      await getDb()
        .select({
          appId: deploymentsTable.appId,
          imageRef: deploymentsTable.imageRef,
          previewId: deploymentsTable.previewId,
          deployKey: deploymentsTable.deployKey,
          commitSha: deploymentsTable.commitSha,
        })
        .from(deploymentsTable)
        .where(eq(deploymentsTable.id, depId))
        .limit(1)
    )[0];
    // A preview never fails over, and its build is not one of the App's releases (#212).
    if (dep?.previewId) return;
    if (dep && !dep.imageRef) {
      const { copyStackReleaseToMembers } =
        await import("../apps/stack-release");
      const { loadAppGraph } = await import("../app-graph-load");
      const app = await loadAppGraph(dep.appId);
      if (app)
        await copyStackReleaseToMembers({
          app,
          serverId,
          deployKey: dep.deployKey,
          commitSha: dep.commitSha,
        });
      return;
    }
    if (!dep?.imageRef) return;
    if (isBuiltImage(dep.imageRef))
      return copyReleaseToMembers(dep.appId, dep.imageRef, serverId);
    const app = (
      await getDb()
        .select({ clusterId: appsTable.clusterId })
        .from(appsTable)
        .where(eq(appsTable.id, dep.appId))
        .limit(1)
    )[0];
    if (app?.clusterId)
      await copyImagesToMembers(app.clusterId, serverId, [dep.imageRef]);
  })().catch((e) => console.warn(`[cluster-images] ${depId}: ${message(e)}`));
}

// (server, image) pairs a copy already put in place in this process: each push asks no member twice.
const HELD_KEY = Symbol.for("deplo.cluster-images.registry-held");
const heldSlot = globalThis as unknown as { [HELD_KEY]?: Set<string> };
const registryHeld: Set<string> = (heldSlot[HELD_KEY] ??= new Set());

/**
 * Puts the registry images a cluster workload runs on every other member of its architecture, from the server that
 * runs it, so a failover there starts from what it holds and never needs the registry. Only between agents that copy
 * registry images; a failure is logged and the next push tries again.
 */
export async function copyImagesToMembers(
  clusterId: string,
  sourceServerId: string,
  refs: string[],
  // A member that pulls its failover images itself is sent only those behind registry credentials.
  toPullers = false,
): Promise<void> {
  const wanted = [...new Set(refs.filter((r) => r && !isBuiltImage(r)))];
  if (wanted.length === 0 || (await instanceFrozen())) return;
  const all = await members(clusterId);
  const source = all.find((m) => m.serverId === sourceServerId);
  if (!source?.arch) return;
  const others = all.filter(
    (m) => m.serverId !== source.serverId && m.arch === source.arch,
  );
  const able = await serversReporting(
    [source.serverId, ...others.map((m) => m.serverId)],
    CLUSTER_REGISTRY_IMAGES_CAPABILITY,
  );
  if (!able.has(source.serverId)) return;
  const pullers = toPullers
    ? new Set<string>()
    : await serversReporting(
        others.map((m) => m.serverId),
        CLUSTER_FAILOVER_IMAGES_CAPABILITY,
      );
  const from = await fingerprintOf(source.serverId);
  if (!from) return;
  for (const t of others.filter(
    (m) => able.has(m.serverId) && !pullers.has(m.serverId),
  ))
    for (const ref of wanted) {
      const key = `${t.serverId} ${ref}`;
      if (registryHeld.has(key)) continue;
      try {
        const fingerprint = await fingerprintOf(t.serverId);
        if (!fingerprint) continue;
        await expectClusterImage(t.serverId, ref, from, IMAGE_RELEASES_KEPT);
        await copyClusterImage(
          source.serverId,
          ref,
          fingerprint,
          IMAGE_RELEASES_KEPT,
        );
        registryHeld.add(key);
      } catch (e) {
        console.warn(`[cluster-images] ${ref} -> ${t.serverId}: ${message(e)}`);
      }
    }
}

/** The images a rendered stack names, for copying them ahead of a failover. */
export function stackImages(composeYaml: string): string[] {
  const out: string[] = [];
  for (const m of composeYaml.matchAll(
    /^\s+image:\s*["']?([^\s"'#]+)["']?\s*$/gm,
  ))
    out.push(m[1]!);
  return out;
}

type BundleStack = {
  stack?: {
    imageRef?: string;
    composeYaml?: string;
    registryAuth?: unknown[];
  };
};

/** Each cluster workload's failover stack: the server that runs it, the registry images it names, and whether they need credentials. */
async function failoverStacks(clusterId: string) {
  const db = getDb();
  const workloads = [
    ...(
      await db
        .select({ id: appsTable.id, serverId: appsTable.serverId })
        .from(appsTable)
        .where(eq(appsTable.clusterId, clusterId))
    ).map((w) => ({ ...w, kind: "app" })),
    ...(
      await db
        .select({ id: databasesTable.id, serverId: databasesTable.serverId })
        .from(databasesTable)
        .where(eq(databasesTable.clusterId, clusterId))
    ).map((w) => ({ ...w, kind: "database" })),
  ];
  const out: { serverId: string; refs: string[]; private: boolean }[] = [];
  for (const w of workloads) {
    const [row] = await db
      .select({ bundleEnc: failoverBundlePushes.bundleEnc })
      .from(failoverBundlePushes)
      .where(
        and(
          eq(failoverBundlePushes.workloadKind, w.kind),
          eq(failoverBundlePushes.workloadId, w.id),
        ),
      )
      .limit(1);
    if (!row || !w.serverId) continue;
    let bundle: BundleStack;
    try {
      bundle = JSON.parse(
        decryptSecretOrThrow(row.bundleEnc, "a failover bundle"),
      ) as BundleStack;
    } catch {
      continue;
    }
    const refs = [
      ...stackImages(bundle.stack?.composeYaml ?? ""),
      bundle.stack?.imageRef ?? "",
    ].filter((r) => r && !isBuiltImage(r));
    if (refs.length > 0)
      out.push({
        serverId: w.serverId,
        refs: [...new Set(refs)],
        private: (bundle.stack?.registryAuth?.length ?? 0) > 0,
      });
  }
  return out;
}

// The size of each registry image where a member holds it: a pull elsewhere must leave a tenth of that disk free.
const BYTES_KEY = Symbol.for("deplo.cluster-images.failover-bytes");
const bytesSlot = globalThis as unknown as {
  [BYTES_KEY]?: Map<string, number>;
};
const failoverBytes: Map<string, number> = (bytesSlot[BYTES_KEY] ??= new Map());

/**
 * Every member that may take a cluster's workloads over holds the registry images they run, pulled ahead (c41: fise's
 * 3.3 GB were pulled at its failover, 76 s). An image behind registry credentials is copied from the server that runs it.
 */
export async function holdClusterFailoverImages(
  clusterId: string,
): Promise<void> {
  if (await instanceFrozen()) return;
  const stacks = await failoverStacks(clusterId);
  const all = await members(clusterId);
  const able = await serversReporting(
    all.map((m) => m.serverId),
    CLUSTER_FAILOVER_IMAGES_CAPABILITY,
  );
  const images = [...new Set(stacks.flatMap((s) => s.refs))]
    .sort()
    .map((imageRef) => ({
      imageRef,
      bytes: failoverBytes.get(imageRef) ?? 0,
    }));
  for (const m of all.filter((m) => able.has(m.serverId))) {
    try {
      for (const got of await holdFailoverImages(m.serverId, images))
        if (got.held && got.bytes > (failoverBytes.get(got.imageRef) ?? 0))
          failoverBytes.set(got.imageRef, got.bytes);
    } catch (e) {
      console.warn(
        `[cluster-images] failover images -> ${m.serverId}: ${message(e)}`,
      );
    }
  }
  for (const s of stacks.filter((s) => s.private))
    await copyImagesToMembers(clusterId, s.serverId, s.refs, true).catch(
      () => undefined,
    );
}

/** Test seam: forget which registry images were copied. */
export function __forgetRegistryCopies(): void {
  registryHeld.clear();
  failoverBytes.clear();
}

/** Members that hold a release, for the placement rule: a member still copying is not a target. */
export async function membersHoldingImage(
  appId: string,
  imageRef: string,
): Promise<string[]> {
  const rows = await getDb()
    .select({ serverId: clusterImageCopies.serverId })
    .from(clusterImageCopies)
    .where(
      and(
        eq(clusterImageCopies.appId, appId),
        eq(clusterImageCopies.imageRef, imageRef),
        eq(clusterImageCopies.state, "held"),
      ),
    );
  return rows.map((r) => r.serverId);
}

type Latest = { appId: string; clusterId: string; ref: string; source: string };

/** Each cluster App's newest recorded release and a server that holds it. */
async function latestReleases(
  clusterId?: string,
  teamId?: string,
): Promise<Latest[]> {
  const apps = await getDb()
    .select({
      id: appsTable.id,
      clusterId: appsTable.clusterId,
      serverId: appsTable.serverId,
    })
    .from(appsTable)
    .where(
      and(
        clusterId ? eq(appsTable.clusterId, clusterId) : undefined,
        teamId ? eq(appsTable.teamId, teamId) : undefined,
      ),
    );
  const mine = apps.filter((a) => a.clusterId);
  if (mine.length === 0) return [];
  const rows = await getDb()
    .select()
    .from(clusterImageCopies)
    .where(
      inArray(
        clusterImageCopies.appId,
        mine.map((a) => a.id),
      ),
    )
    .orderBy(
      desc(clusterImageCopies.createdAt),
      desc(clusterImageCopies.imageRef),
    );
  const out: Latest[] = [];
  for (const a of mine) {
    const newest = rows.find((r) => r.appId === a.id);
    if (!newest) continue;
    const holders = rows.filter(
      (r) =>
        r.appId === a.id &&
        r.imageRef === newest.imageRef &&
        r.state === "held",
    );
    // The server that runs it now is the natural source; any holder will do.
    const held = holders.find((r) => r.serverId === a.serverId) ?? holders[0];
    if (held)
      out.push({
        appId: a.id,
        clusterId: a.clusterId!,
        ref: newest.imageRef,
        source: held.serverId,
      });
  }
  return out;
}

async function progressOf(l: Latest) {
  const all = await members(l.clusterId);
  const arch = all.find((m) => m.serverId === l.source)?.arch ?? "";
  if (!arch) return { held: 0, total: 0 };
  const eligible = all.filter((m) => m.arch === arch).map((m) => m.serverId);
  const holding = new Set(await membersHoldingImage(l.appId, l.ref));
  return {
    held: eligible.filter((id) => holding.has(id)).length,
    total: eligible.length,
  };
}

/**
 * The active team's Apps on this cluster whose newest release has not reached every server of its architecture:
 * "web: on 2 of 3 servers". An App that is everywhere is not listed, so the line clears itself.
 */
export async function listClusterImageProgress(
  clusterId: string,
): Promise<ClusterImageProgress[]> {
  const teamId = await requireActiveTeamId();
  const out: ClusterImageProgress[] = [];
  const names = new Map(
    (
      await getDb()
        .select({ id: appsTable.id, name: appsTable.name })
        .from(appsTable)
        .where(
          and(eq(appsTable.clusterId, clusterId), eq(appsTable.teamId, teamId)),
        )
    ).map((a) => [a.id, a.name]),
  );
  for (const l of await latestReleases(clusterId, teamId)) {
    const p = await progressOf(l);
    if (p.held < p.total)
      out.push({ appId: l.appId, appName: names.get(l.appId) ?? "", ...p });
  }
  return out.sort((a, b) => a.appName.localeCompare(b.appName));
}

/** The sweep's job: a member that was offline, a failed copy or a server that joined later gets the image now. */
export async function reconcileClusterImages(): Promise<void> {
  const clusters = new Set(
    (
      await getDb()
        .selectDistinct({ id: clusterMembersTable.clusterId })
        .from(clusterMembersTable)
    ).map((r) => r.id),
  );
  for (const id of clusters) await holdClusterFailoverImages(id);
  for (const l of await latestReleases()) {
    if (await instanceFrozen()) return;
    const p = await progressOf(l);
    if (p.held < p.total) await copyReleaseToMembers(l.appId, l.ref, l.source);
  }
}
