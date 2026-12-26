import "server-only";

import { and, desc, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  appPorts as appPortsTable,
  apps as appsTable,
} from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { pendingTeardowns } from "../../db/schema/control-plane/deployments";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import {
  suspensionRunning,
  teams as teamsTable,
} from "../../db/schema/control-plane/identity";
import {
  ipAssignments,
  ipPortsLeft,
  serverIpAddresses,
  type PortsKind,
} from "../../db/schema/control-plane/network";
import { actorName } from "../../auth/current-user";
import { newId, nowIso } from "../../ids";
import { requireInstanceAdmin } from "../../membership";
import { activityText, type ActivityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { connectAgent } from "../../infra/agent-client/connect";
import {
  ADDRESS_USERS_CAPABILITY,
  NETWORK_EGRESS_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { rehostWildcard, wildcardEmbeddedIp } from "../../deploy/domains";
import { rerouteApp } from "../../deploy/build/reroute";
import {
  readStackImageFromYaml,
  stackComesBackAlone,
  stackPublishesOn,
} from "../../deploy/build/stack-yaml";
import { stackName } from "../../deploy/deploy-key";
import { rehostPublicDatabases, rerouteDatabase } from "../databases/stack";
import { dispatchInstanceAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import type { AppStatus } from "../../types/app";
import { usesComposeStack } from "../../utils";
import { recordActivity } from "../activity";
import { loadAppGraph } from "../app-graph-load";
import { isPausedForMove } from "../deplo-move/source-guard";
import { syncProductionUrl } from "../domains/primary-domain";
import { repointRedirects } from "../domains/www-pairing";
import { hasPendingLock, withKeyedLock } from "../keyed-mutex";
import { serverWildcardIp } from "../servers/addresses";
import { getServerById } from "../servers/roster";
import { destroyStackOn } from "../volume-migration";
import {
  appReadOnly,
  teamBounds,
  type TeamBounds,
} from "../team-lifecycle/bounds";
import {
  heldOn,
  releasesWaitingOn,
  stopWaiting,
  waitsOn,
  wildcardIpFor,
} from "./binding";
import {
  applyEgressPlan,
  egressOfNetworks,
  homeNetworks,
  teamEgressPlan,
} from "./egress";
import { bindOn, cleanPoolAddress } from "./pool";
import { othersOn } from "./users";

export interface AssignAddressInput {
  serverId: string;
  address: string;
  teamId: string;
  /** Only this App publishes on it and leaves from it. */
  appId?: string | null;
}

export const poolLock = (serverId: string) => `ip-pool:${serverId}`;

export async function assignAddress(
  input: AssignAddressInput,
): Promise<string> {
  await requireInstanceAdmin();
  return assignAddressAs(input, { actor: await actorName() });
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function assignAddressAs(
  input: AssignAddressInput,
  opts: {
    actor: string;
    billingClientRef?: string | null;
    /** Called once every next deploy uses the address: only the reroutes of what runs are left. */
    onSaved?: (id: string) => void;
  },
): Promise<string> {
  const address = cleanPoolAddress(input.address);
  const server = await getServerById(input.serverId);
  if (!server) throw userError("apps.server.notFound");
  return withKeyedLock(poolLock(server.id), async () => {
    const db = getDb();
    const assertDedicated = async () => {
      const [pool] = await db
        .select({ kind: serverIpAddresses.kind })
        .from(serverIpAddresses)
        .where(
          and(
            eq(serverIpAddresses.serverId, server.id),
            eq(serverIpAddresses.address, address),
          ),
        );
      if (pool?.kind !== "dedicated")
        throw userError("servers.ipPool.notDedicated", { address });
    };
    await assertDedicated();
    if ((await heldOn(server.id)).some((h) => h.address === address))
      throw userError("servers.ipPool.taken", { address });
    // The server last: what is still coming up is held by the first check, and is up by the second.
    const left = await portsStillOn(server.id, address);
    left.push(
      ...(await othersOn(server.id, address, {
        teamId: input.teamId,
        appId: input.appId ?? null,
      })),
    );
    if (left.length > 0)
      throw userError("servers.ipPool.portsLeftOn", {
        address,
        names: [...new Set(left)].join(", "),
      });
    const [team] = await db
      .select({ name: teamsTable.name })
      .from(teamsTable)
      .where(eq(teamsTable.id, input.teamId));
    if (!team) throw userError("teams.notFound");
    let appName: string | null = null;
    if (input.appId) {
      const [app] = await db
        .select({ name: appsTable.name })
        .from(appsTable)
        .where(
          and(
            eq(appsTable.id, input.appId),
            eq(appsTable.teamId, input.teamId),
            eq(appsTable.serverId, server.id),
          ),
        );
      if (!app) throw userError("servers.ipPool.appElsewhere");
      appName = app.name;
    }
    await bindOn(server.id, server.name, address);
    const id = newId("ipa");
    try {
      const given = await db
        .insert(ipAssignments)
        .values({
          id,
          serverId: server.id,
          address,
          teamId: input.teamId,
          teamName: team.name,
          appId: input.appId ?? null,
          appName,
          billingClientRef: opts.billingClientRef ?? null,
          assignedBy: opts.actor,
          assignedAt: nowIso(),
        })
        .onConflictDoNothing()
        .returning({ id: ipAssignments.id });
      if (!given.length) throw userError("servers.ipPool.taken", { address });
      // The pool may change while the server answers; a held address no longer can.
      await assertDedicated();
      await moveNetworks(server.id, input.teamId, address);
      await markPending(server.id, input.teamId, input.appId ?? null);
    } catch (e) {
      // The bind outlives a reboot: without its row nobody would ever release it.
      await db.delete(ipAssignments).where(eq(ipAssignments.id, id));
      await moveNetworks(server.id, input.teamId, address)
        .then(async () => {
          // Another panel process gave it meanwhile: it is that team's now.
          if (!(await heldOn(server.id)).some((h) => h.address === address))
            await unbind(server.id, address);
        })
        .catch((undo) =>
          console.warn(
            `[deplo] undoing the assign of ${address} failed:`,
            undo,
          ),
        );
      throw e;
    }
    await recordActivity(
      "instance",
      activityText("teams.ipAssigned", { address }),
      opts.actor,
      input.appId ?? null,
      input.teamId,
    );
    const moved = await moveTeamNames(
      server.id,
      input.teamId,
      address,
      opts.actor,
    );
    opts.onSaved?.(id);
    await rerouteMoved(moved);
    return id;
  });
}

export async function releaseAddress(assignmentId: string): Promise<void> {
  await requireInstanceAdmin();
  await releaseAddressAs(assignmentId, { actor: await actorName() });
}

export async function releaseAddressAs(
  assignmentId: string,
  opts: {
    actor: string;
    /** Called once the address is off the server: only the workloads that used it are left to re-apply. */
    onSaved?: () => void;
  },
): Promise<void> {
  const db = getDb();
  const current = () =>
    db
      .select()
      .from(ipAssignments)
      .where(
        and(
          eq(ipAssignments.id, assignmentId),
          isNull(ipAssignments.releasedAt),
        ),
      );
  const [found] = await current();
  if (!found) throw userError("servers.ipPool.notAssigned");
  await withKeyedLock(poolLock(found.serverId), async () => {
    const [row] = await current();
    if (!row) throw userError("servers.ipPool.notAssigned");
    // Asks the server for each removal, so it goes first: the list below is read right before the marks.
    const deleted = await deletedStillOn(row);
    const workloads = await mayHavePorts(row);
    const at = nowIso();
    const marks = [
      ...workloads.apps.map((a) => ({ kind: "app" as const, id: a.id })),
      ...workloads.dbs.map((d) => ({ kind: "database" as const, id: d.id })),
      ...deleted.map((id) => ({ kind: "app" as const, id })),
    ].map(({ kind, id }) => ({ assignmentId: row.id, kind, workloadId: id }));
    let added: { kind: PortsKind; id: string }[] = [];
    // Marked before anything is tried: whatever stops Deplo from here on, the address stays held.
    await db.transaction(async (tx) => {
      if (marks.length)
        added = await tx
          .insert(ipPortsLeft)
          .values(marks)
          .onConflictDoNothing()
          .returning({ kind: ipPortsLeft.kind, id: ipPortsLeft.workloadId });
      await tx
        .update(ipAssignments)
        .set({ releasedAt: at, releasedBy: opts.actor, releaseOpen: true })
        .where(eq(ipAssignments.id, row.id));
    });
    // Only now: whatever renders from here on no longer sees the address.
    const busy = row.appId ? [] : await busyDatabases(row, workloads.dbs);
    added.push(...busy);
    try {
      await takeOff(row);
    } catch (e) {
      // Still on the server: the team keeps it until a release goes through.
      await db.transaction(async (tx) => {
        for (const m of added)
          await tx
            .delete(ipPortsLeft)
            .where(
              and(
                eq(ipPortsLeft.assignmentId, row.id),
                eq(ipPortsLeft.kind, m.kind),
                eq(ipPortsLeft.workloadId, m.id),
              ),
            );
        await tx
          .update(ipAssignments)
          .set({ releasedAt: null, releasedBy: null, releaseOpen: false })
          .where(eq(ipAssignments.id, row.id));
      });
      // Its networks may already leave from the server's address.
      await moveNetworks(row.serverId, row.teamId, row.address).catch((undo) =>
        console.warn(
          `[deplo] undoing the release of ${row.address} failed:`,
          undo,
        ),
      );
      throw e;
    }
    for (const { id } of busy) void reapplyWhenFree(id);
    await settleRelease(row, workloads, opts);
  });
}

/** Goes on with a release a restart cut short, from wherever it stopped: every step can run again. */
export async function finishRelease(assignmentId: string): Promise<void> {
  const db = getDb();
  const open = () =>
    db
      .select()
      .from(ipAssignments)
      .where(
        and(
          eq(ipAssignments.id, assignmentId),
          eq(ipAssignments.releaseOpen, true),
        ),
      );
  const [found] = await open();
  if (!found) return;
  await withKeyedLock(poolLock(found.serverId), async () => {
    const [row] = await open();
    if (!row) return;
    const freed = await takeOff(row);
    // Given again since: nobody else was on it then, and its ports are its new holder's.
    const workloads = freed ? await mayHavePorts(row) : { apps: [], dbs: [] };
    await settleRelease(row, workloads, { actor: row.releasedBy ?? "Deplo" });
  });
}

/** Off the server, unless somebody was given it since: then only the networks are put right. */
async function takeOff(row: Released): Promise<boolean> {
  await moveNetworks(row.serverId, row.teamId, row.address);
  if ((await heldOn(row.serverId)).some((h) => h.address === row.address))
    return false;
  await unbind(row.serverId, row.address);
  return true;
}

/** The address is off the server: the names and the ports of what used it follow. */
async function settleRelease(
  row: Released,
  workloads: Awaited<ReturnType<typeof mayHavePorts>>,
  opts: { actor: string; onSaved?: () => void },
): Promise<void> {
  const bounds = await teamBounds(row.teamId);
  await recordRelease(
    row,
    activityText("teams.ipReleased", { address: row.address }),
    opts.actor,
  );
  const moved = await moveTeamNames(
    row.serverId,
    row.teamId,
    row.address,
    opts.actor,
  );
  opts.onSaved?.();
  await reapplyPorts(row, workloads, opts.actor, bounds);
  if (!row.appId) await rehostPublicDatabases(row.serverId, row.teamId);
  await rerouteMoved(moved, bounds);
  await getDb()
    .update(ipAssignments)
    .set({ releaseOpen: false })
    .where(eq(ipAssignments.id, row.id));
}

/** After an App changed hands with an address: its names follow, and what runs is put on them. */
export async function rehostTeamNames(
  serverId: string,
  teamId: string,
  changed: string,
  actor: string,
): Promise<void> {
  await rerouteMoved(await moveTeamNames(serverId, teamId, changed, actor));
}

// A generated name carries the address the App answers on, so it follows the assign or release like a rename.
async function moveTeamNames(
  serverId: string,
  teamId: string,
  changed: string,
  actor: string,
): Promise<Set<string>> {
  const moved = new Set<string>();
  const server = await getServerById(serverId);
  if (!server) return moved;
  const held = await heldOn(serverId);
  // Only names on an address this change is about: the server's, the one that moved, the team's own.
  const ours = new Set([
    await serverWildcardIp(server),
    changed,
    ...held.filter((h) => h.teamId === teamId).map((h) => h.address),
  ]);
  const rows = await getDb()
    .select({
      id: domainsTable.id,
      name: domainsTable.name,
      appId: domainsTable.appId,
    })
    .from(domainsTable)
    .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId))
    .where(
      and(
        eq(appsTable.serverId, serverId),
        eq(appsTable.teamId, teamId),
        eq(domainsTable.source, "auto"),
      ),
    );
  let renamed = 0;
  let to = changed;
  for (const row of rows) {
    const from = wildcardEmbeddedIp(row.name);
    if (!from || !ours.has(from)) continue;
    const ip = await wildcardIpFor(server, { id: row.appId, teamId }, held);
    const name = ip ? rehostWildcard(row.name, ip) : row.name;
    if (name === row.name) continue;
    await getDb()
      .update(domainsTable)
      // A generated name resolves to the address it carries, so it is right by construction.
      .set({ name, status: "valid" })
      .where(eq(domainsTable.id, row.id));
    await repointRedirects(row.appId, row.name, name, teamId);
    moved.add(row.appId);
    renamed++;
    to = ip!;
  }
  for (const appId of moved) await syncProductionUrl(appId);
  if (renamed > 0)
    await recordActivity(
      "instance",
      activityText("teams.ipNamesMoved", { count: renamed, address: to }),
      actor,
      null,
      teamId,
    );
  return moved;
}

async function rerouteMoved(
  moved: Set<string>,
  bounds?: TeamBounds,
): Promise<void> {
  for (const appId of moved) {
    // A release never brings a suspended App up: its next render carries the name.
    if (bounds && appReadOnly(bounds, appId)) continue;
    // The rename is saved: a reroute that fails here lands with the App's next deploy.
    await rerouteApp(appId).catch((e) =>
      console.warn(`[deplo] reroute after an address change failed:`, e),
    );
  }
}

/** In the team's Activity, and the App's while it is still in it; a deleted team has none. */
async function recordRelease(
  row: Released,
  text: ActivityText,
  actor: string,
): Promise<void> {
  const db = getDb();
  if (!(await db.$count(teamsTable, eq(teamsTable.id, row.teamId)))) return;
  const own =
    row.appId &&
    (await db.$count(
      appsTable,
      and(eq(appsTable.id, row.appId), eq(appsTable.teamId, row.teamId)),
    ));
  await recordActivity(
    "instance",
    text,
    actor,
    own ? row.appId : null,
    row.teamId,
  );
}

/** The team's networks, and any other the server still sends out from the address: a stopped App stays on the network it left. */
async function moveNetworks(
  serverId: string,
  teamId: string,
  address: string,
): Promise<void> {
  const held = await heldOn(serverId);
  const conn = await connectAgent(serverId);
  try {
    const { capabilities } = await conn.hello();
    const tells = capabilities.includes(ADDRESS_USERS_CAPABILITY);
    const { networks } = tells
      ? await conn.addressUsers({ address })
      : { networks: [] };
    const plan = new Map([
      ...(await egressOfNetworks(serverId, networks, held)),
      ...(await teamEgressPlan(
        serverId,
        teamId,
        held,
        tells ? [] : await homeNetworks(teamId),
      )),
    ]);
    if (plan.size === 0) return;
    if (!capabilities.includes(NETWORK_EGRESS_CAPABILITY))
      throw userError("servers.ipPool.dockerTooOld");
    await applyEgressPlan(conn, plan);
  } finally {
    conn.close();
  }
}

async function unbind(serverId: string, address: string): Promise<void> {
  const conn = await connectAgent(serverId);
  try {
    await conn.unbindAddress({ address });
  } finally {
    conn.close();
  }
}

async function stackOn(serverId: string, slug: string) {
  const conn = await connectAgent(serverId);
  try {
    return await conn.readStack(slug);
  } finally {
    conn.close();
  }
}

// What they bring up may have been rendered before the release, whatever the stack says now.
const MID_CHANGE = new Set<AppStatus>(["queued", "building", "restoring"]);

/** Whether an App that was not rendered again may still publish on the address: it runs, or can come back as it was. */
async function mayPublishOn(
  appId: string,
  row: { serverId: string; address: string },
  stopFailed: boolean,
  marked: boolean,
): Promise<boolean> {
  const app = await loadAppGraph(appId);
  if (!app) return false;
  const moving = app.serverId !== row.serverId;
  if (!moving && MID_CHANGE.has(app.status)) return true;
  const stack = await stackOn(row.serverId, app.slug);
  if (!stack.exists) return false;
  // A file without the address may be one whose apply failed: the old container still has it, unless the App never had ports.
  if (!stackPublishesOn(stack.yaml, row.address))
    return (
      (marked || moving || stopFailed || stackComesBackAlone(stack.yaml)) &&
      Boolean(app.ports?.length || app.compose?.trim())
    );
  if (moving || stopFailed || app.status !== "idle") return true;
  if (await isPausedForMove("app", appId)) return true;
  const renderable =
    (usesComposeStack(app) && Boolean(app.compose?.trim())) ||
    readStackImageFromYaml(stack.yaml, stackName(app.slug)) !== null;
  return !renderable || stackComesBackAlone(stack.yaml);
}

/** A suspended App its server stopped at last: the addresses it can no longer publish on stop waiting for it. */
export async function freeAfterStop(appId: string): Promise<void> {
  const rows = await getDb()
    .select({
      id: ipAssignments.id,
      serverId: ipAssignments.serverId,
      address: ipAssignments.address,
    })
    .from(ipAssignments)
    .where(waitsOn("app", appId));
  for (const row of rows)
    try {
      if (!(await mayPublishOn(appId, row, false, true)))
        await stopWaiting("app", appId, eq(ipAssignments.id, row.id));
    } catch (e) {
      console.warn(`[deplo] ${appId} still holds ${row.address}:`, e);
    }
}

type Released = Pick<
  typeof ipAssignments.$inferSelect,
  "id" | "serverId" | "teamId" | "appId" | "address"
>;

const appsOf = (row: Released) =>
  and(
    or(
      eq(appsTable.serverId, row.serverId),
      eq(appsTable.migrateFromServerId, row.serverId),
    ),
    eq(appsTable.teamId, row.teamId),
    row.appId ? eq(appsTable.id, row.appId) : undefined,
  );

/** Deleted stacks whose containers may still publish on the address: their teardown has not gone through. */
async function deletedStillOn(row: Released): Promise<string[]> {
  const pending = await getDb()
    .select({
      deployKey: pendingTeardowns.deployKey,
      id: pendingTeardowns.projectLabel,
    })
    .from(pendingTeardowns)
    .where(eq(pendingTeardowns.serverId, row.serverId));
  const still: string[] = [];
  for (const p of pending) {
    const stack = await stackOn(row.serverId, p.deployKey).catch(() => null);
    if (
      p.id === row.appId ||
      !stack ||
      (stack.exists && stackPublishesOn(stack.yaml, row.address))
    )
      still.push(p.id);
  }
  return still;
}

/** What a release re-applies, or finds to hold nothing: the team's, and what a transfer or a restore left on the address. */
async function mayHavePorts(row: Released) {
  const db = getDb();
  const marked = await db
    .select({ kind: ipPortsLeft.kind, id: ipPortsLeft.workloadId })
    .from(ipPortsLeft)
    .where(eq(ipPortsLeft.assignmentId, row.id));
  const of = (kind: PortsKind) =>
    marked.filter((m) => m.kind === kind).map((m) => m.id);
  const [apps, dbs] = await Promise.all([
    db
      .select({
        id: appsTable.id,
        name: appsTable.name,
        teamId: appsTable.teamId,
        slug: appsTable.slug,
        serverId: appsTable.serverId,
        source: appsTable.source,
        compose: appsTable.compose,
        dockerImage: appsTable.dockerImage,
      })
      .from(appsTable)
      .where(or(appsOf(row), inArray(appsTable.id, of("app")))),
    db
      .select({
        id: databasesTable.id,
        name: databasesTable.name,
        teamId: databasesTable.teamId,
        host: databasesTable.host,
      })
      .from(databasesTable)
      .where(
        or(
          inArray(databasesTable.id, of("database")),
          row.appId
            ? undefined
            : and(
                eq(databasesTable.serverId, row.serverId),
                eq(databasesTable.teamId, row.teamId),
                eq(databasesTable.exposedPublicly, true),
                // A stopped one publishes nothing, and Start renders it again.
                ne(databasesTable.status, "stopped"),
              ),
        ),
      ),
  ]);
  return {
    apps: apps.map((a) => ({ ...a, marked: of("app").includes(a.id) })),
    dbs: dbs.map((d) => ({ ...d, marked: of("database").includes(d.id) })),
  };
}

/** The team's other databases something is changing right now, on any server: it may bring them up with a file rendered before the release. */
async function busyDatabases(
  row: Released,
  known: { id: string }[],
): Promise<{ kind: "database"; id: string }[]> {
  const db = getDb();
  const all = await db
    .select({ id: databasesTable.id })
    .from(databasesTable)
    .where(eq(databasesTable.teamId, row.teamId));
  const busy = all.filter(
    ({ id }) => hasPendingLock(id) && !known.some((k) => k.id === id),
  );
  if (busy.length > 0)
    await db
      .insert(ipPortsLeft)
      .values(
        busy.map(({ id }) => ({
          assignmentId: row.id,
          kind: "database" as const,
          workloadId: id,
        })),
      )
      .onConflictDoNothing();
  return busy.map(({ id }) => ({ kind: "database", id }));
}

async function reapplyWhenFree(id: string): Promise<void> {
  await withKeyedLock(id, async () => {
    const [now] = await getDb()
      .select({
        status: databasesTable.status,
        serverId: databasesTable.serverId,
      })
      .from(databasesTable)
      .where(eq(databasesTable.id, id));
    // A stopped one is rendered at its Start.
    if (
      now?.status === "running" &&
      (await releasesWaitingOn("database", id, now.serverId)).length > 0
    )
      await rerouteDatabase(id);
  }).catch((e) =>
    console.warn(`[deplo] moving ${id} off a released address:`, e),
  );
}

// Running ports would stay on the unbound address: they move now, not at the next deploy (decision 2026-12-25).
async function reapplyPorts(
  row: Released,
  { apps, dbs }: Awaited<ReturnType<typeof mayHavePorts>>,
  actor: string,
  bounds: TeamBounds,
): Promise<void> {
  const db = getDb();
  const [withPorts, unstopped] = await Promise.all([
    db
      .selectDistinct({ id: appPortsTable.appId })
      .from(appPortsTable)
      .where(
        inArray(
          appPortsTable.appId,
          apps.map((a) => a.id),
        ),
      ),
    db
      .select({ id: suspensionRunning.id })
      .from(suspensionRunning)
      .where(
        and(
          eq(suspensionRunning.kind, "app"),
          inArray(
            suspensionRunning.id,
            apps.map((a) => a.id),
          ),
          isNotNull(suspensionRunning.stopError),
        ),
      ),
  ]);
  const ported = new Set(withPorts.map((p) => p.id));
  const stopFailed = new Set(unstopped.map((u) => u.id));
  const names: string[] = [];
  let left = false;
  const attempt = async (
    kind: PortsKind,
    w: { id: string; name: string; teamId: string },
    mayStay: () => Promise<boolean>,
  ) => {
    try {
      if (!(await mayStay()))
        return await stopWaiting(kind, w.id, eq(ipAssignments.id, row.id));
    } catch (e) {
      console.warn(`[deplo] moving ${w.name}'s ports off ${row.address}:`, e);
    }
    left = true;
    // The team reads only its own names.
    if (w.teamId === row.teamId) names.push(w.name);
  };
  for (const app of apps)
    await attempt("app", app, async () => {
      const elsewhere = app.serverId !== row.serverId;
      // A render would start a suspended App, and one moving away renders on its new server.
      const theirs =
        app.teamId === row.teamId ? bounds : await teamBounds(app.teamId);
      if (
        !elsewhere &&
        !stopFailed.has(app.id) &&
        !appReadOnly(theirs, app.id)
      ) {
        // Ports taken off since its last deploy, or a source changed since, still show in the stack.
        const publishes =
          app.marked ||
          usesComposeStack({ ...app, repo: null }) ||
          ported.has(app.id) ||
          stackPublishesOn(
            (await stackOn(row.serverId, app.slug)).yaml,
            row.address,
          );
        if (!publishes || (await rerouteApp(app.id)) !== "deferred")
          return false;
      }
      return mayPublishOn(app.id, row, stopFailed.has(app.id), app.marked);
    });
  for (const d of dbs)
    await attempt("database", d, async () => {
      const [now] = await db
        .select({ status: databasesTable.status })
        .from(databasesTable)
        .where(eq(databasesTable.id, d.id));
      // One being created moves off when it is up (provision.ts): its lock is held for the whole pull.
      if (now?.status === "provisioning") return true;
      if (now?.status === "error") {
        const stack = await stackOn(row.serverId, d.host);
        return (
          stack.exists &&
          (d.marked || stackPublishesOn(stack.yaml, row.address))
        );
      }
      if (now?.status !== "running") return false;
      return withKeyedLock(
        d.id,
        async () => (await rerouteDatabase(d.id)) === "deferred",
      );
    });
  if (!left) return;
  if (names.length > 0)
    await recordRelease(
      row,
      activityText("teams.ipPortsNotMoved", {
        address: row.address,
        names: names.join(", "),
      }),
      actor,
    );
  await alertPortsNotMoved(row);
}

/** Tells the staff an address still has ports on it that are not its holder's. */
export async function alertPortsNotMoved(
  row: Pick<Released, "id" | "serverId" | "address">,
): Promise<void> {
  const server = await getServerById(row.serverId);
  dispatchInstanceAlert({
    key: "ip_ports_not_moved",
    serverId: row.serverId,
    dedupe: { id: row.id, state: "left" },
    ...localized((t) => ({
      title: t("servers.portsNotMoved.title", { address: row.address }),
      body: t("servers.portsNotMoved.body", {
        address: row.address,
        server: server?.name ?? row.serverId,
      }),
    })),
    path: `/settings/servers/${row.serverId}?tab=network`,
  });
}

// What was deleted or moved away holds the address only until its containers are gone from there.
async function portsStillOn(
  serverId: string,
  address: string,
): Promise<string[]> {
  const db = getDb();
  const given = and(
    eq(ipAssignments.serverId, serverId),
    eq(ipAssignments.address, address),
  );
  const [marks, [last]] = await Promise.all([
    db
      .select({ kind: ipPortsLeft.kind, id: ipPortsLeft.workloadId })
      .from(ipPortsLeft)
      .innerJoin(ipAssignments, eq(ipAssignments.id, ipPortsLeft.assignmentId))
      .where(given),
    db
      .select({ teamId: ipAssignments.teamId, appId: ipAssignments.appId })
      .from(ipAssignments)
      .where(given)
      .orderBy(desc(ipAssignments.releasedAt))
      .limit(1),
  ]);
  const of = (kind: PortsKind) =>
    marks.filter((m) => m.kind === kind).map((m) => m.id);
  const [apps, dbs, removals] = await Promise.all([
    db
      .select({
        id: appsTable.id,
        name: appsTable.name,
        slug: appsTable.slug,
      })
      .from(appsTable)
      .where(inArray(appsTable.id, of("app"))),
    db
      .select({
        id: databasesTable.id,
        name: databasesTable.name,
        status: databasesTable.status,
      })
      .from(databasesTable)
      .where(inArray(databasesTable.id, of("database"))),
    db
      .select({
        id: pendingTeardowns.projectLabel,
        name: pendingTeardowns.label,
      })
      .from(pendingTeardowns)
      .where(
        and(
          eq(pendingTeardowns.serverId, serverId),
          or(
            inArray(
              pendingTeardowns.projectLabel,
              marks.map((m) => m.id),
            ),
            last &&
              and(
                eq(pendingTeardowns.teamId, last.teamId),
                last.appId
                  ? eq(pendingTeardowns.projectLabel, last.appId)
                  : undefined,
              ),
          ),
        ),
      ),
  ]);
  const names = removals.map((w) => w.name);
  // Every Start renders a database again, so past a change in progress only its containers hold the address, and the server names those.
  for (const d of dbs)
    if (
      d.status === "provisioning" ||
      hasPendingLock(d.id) ||
      (await isPausedForMove("database", d.id))
    )
      names.push(d.name);
  for (const app of apps) {
    if (removals.some((r) => r.id === app.id)) continue;
    if (!(await removeLeftStack(serverId, app))) names.push(app.name);
  }
  return [...new Set(names)];
}

/** The stack of an App that lives on another server now: its move could not remove it, so it goes here, its volumes kept. */
async function removeLeftStack(
  serverId: string,
  app: { id: string; slug: string },
): Promise<boolean> {
  const key = `app-lifecycle:${app.id}`;
  // A deploy, a move or a restore has it: the next try finds out where it ended up.
  if (hasPendingLock(key)) return false;
  return withKeyedLock(key, async () => {
    const [now] = await getDb()
      .select({
        on: appsTable.serverId,
        from: appsTable.migrateFromServerId,
      })
      .from(appsTable)
      .where(eq(appsTable.id, app.id));
    // Read again under the lock: one that came back meanwhile lives there.
    if (!now || now.on === serverId || now.from === serverId) return false;
    try {
      await destroyStackOn(serverId, app.slug, false);
    } catch (e) {
      console.warn(`[deplo] ${app.slug} is still on ${serverId}:`, e);
      return false;
    }
    await stopWaiting("app", app.id, eq(ipAssignments.serverId, serverId));
    return true;
  });
}

// Published ports move to the new address at the next deploy, as any other change that needs one.
async function markPending(
  serverId: string,
  teamId: string,
  appId: string | null,
): Promise<void> {
  await getDb()
    .update(appsTable)
    .set({ pendingChangesAt: nowIso() })
    .where(
      and(
        eq(appsTable.serverId, serverId),
        eq(appsTable.teamId, teamId),
        appId ? eq(appsTable.id, appId) : undefined,
      ),
    );
}
