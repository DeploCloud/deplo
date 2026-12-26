import { test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";

import { activities } from "../../db/schema/control-plane/activity";
import { apps } from "../../db/schema/control-plane/apps";
import { domains } from "../../db/schema/control-plane/domains";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { wildcardEmbeddedIp } from "../../deploy/domains";
import { SERVER_1 } from "../app-graph-test-helpers";
import { TEAM_A, TEAM_B } from "../identity-test-helpers";
import { portBindingFor } from "../ip-pool/binding";
import { serverAddressPool } from "../ip-pool/pool";
import {
  agentCapabilities,
  autoDomain,
  blockedBy,
  calls,
  db,
  during,
  GONE,
  releaseFixture,
  STAFF,
  staff,
} from "../ip-pool/release-ports-test-helpers";
import { withKeyedLock } from "../keyed-mutex";
import { assertOnlyItsBadge, runner } from "./gate-test-helpers";
import { networkActions } from "./network";

releaseFixture();

const run = runner(networkActions);
const web = { id: "prj_web", teamId: TEAM_A, serverId: SERVER_1 };
const settled = () => withKeyedLock(`ip-pool:${SERVER_1}`, async () => {});
const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;
const pooled = () =>
  run("ip.pool.set", {
    serverId: SERVER_1,
    address: GONE,
    kind: "dedicated",
  });
const assign = (over: object = {}) =>
  run("ip.assign", {
    serverId: SERVER_1,
    address: GONE,
    teamId: TEAM_A,
    ...over,
  });

/** What `act` answered while the server had not brought any App up again yet, then lets it. */
async function answeredEarly<T>(act: () => Promise<T>): Promise<T> {
  let free = () => {};
  const held = new Promise<void>((r) => (free = r));
  during.reroute = () => held;
  const started = calls.length;
  const answer = await act();
  assert.ok(
    calls.slice(started).filter((c) => c.startsWith("reroute")).length <= 1,
    "at most the first App was asked, and it has not answered",
  );
  free();
  return answer;
}

test("every network action refuses whoever is not on its own badge", () =>
  assertOnlyItsBadge(networkActions, { admin: STAFF, teamId: TEAM_B }));

test("ip.assign answers once the next deploy uses the address, before the Apps move", async () => {
  await pooled();
  await autoDomain("prj_web", "web");
  const { assignmentId } = await answeredEarly(async () => {
    const answer = await assign({ billingClientRef: "client-42" });
    assert.equal(answer.accepted, true);
    assert.equal((await portBindingFor(web))?.address, GONE);
    const [name] = await db.select().from(domains);
    assert.equal(wildcardEmbeddedIp(name!.name), GONE);
    const [app] = await db.select().from(apps).where(eq(apps.id, "prj_web"));
    assert.ok(app!.pendingChangesAt, "staff and the team see a deploy is due");
    return answer;
  });
  await settled();
  assert.ok(calls.includes("reroute web"));
  const [kept] = await db.select().from(ipAssignments);
  assert.deepEqual(
    [kept!.id, kept!.billingClientRef, kept!.assignedBy],
    [assignmentId, "client-42", "hosting"],
  );
});

test("ip.assign refuses at once, and leaves nothing behind", async () => {
  await assert.rejects(assign(), refusal("servers.ipPool.notDedicated"));
  await pooled();
  await assert.rejects(
    assign({ teamId: TEAM_B, appId: "prj_web" }),
    (e: { code?: string }) => e.code === "NOT_FOUND",
  );
  await assert.rejects(
    assign({ appId: "prj_nobody" }),
    refusal("apps.notFound"),
  );
  agentCapabilities.splice(0);
  await assert.rejects(assign(), refusal("servers.ipPool.agentTooOld"));
  assert.equal(await db.$count(ipAssignments), 0);
});

test("ip.release answers once the address is off the server, and holds it until the ports are too", async () => {
  await pooled();
  await autoDomain("prj_web", "web");
  const { assignmentId } = await assign();
  await settled();
  const other = () => assign({ teamId: TEAM_B });
  await answeredEarly(async () => {
    assert.deepEqual(await run("ip.release", { assignmentId }), {
      accepted: true,
    });
    const [row] = await db.select().from(ipAssignments);
    assert.ok(row!.releasedAt);
  });
  await settled();
  assert.ok((await other()).accepted, "free once every port moved");
});

test("ip.assign and ip.release said again answer as the first time", async () => {
  await pooled();
  const first = await assign();
  await settled();
  assert.deepEqual(await assign(), first);
  assert.equal(await db.$count(ipAssignments), 1);
  for (const other of [{ teamId: TEAM_B }, { appId: "prj_web" }])
    await assert.rejects(assign(other), refusal("servers.ipPool.taken"));
  const release = () => run("ip.release", { assignmentId: first.assignmentId });
  assert.deepEqual(await release(), { accepted: true });
  await settled();
  const [released] = await db.select().from(ipAssignments);
  assert.deepEqual(await release(), { accepted: true });
  assert.deepEqual(await db.select().from(ipAssignments), [released]);
});

test("a release the panel did not finish keeps the address from everyone else", async () => {
  await pooled();
  const { assignmentId } = await assign();
  await settled();
  during.reroute = async () => {
    throw new Error("the panel went away");
  };
  await run("ip.release", { assignmentId });
  await settled();
  await assert.rejects(assign({ teamId: TEAM_B }), blockedBy(/web/));
});

test("ip.release refuses at once, and a server that keeps the address keeps the assignment", async () => {
  await assert.rejects(
    run("ip.release", { assignmentId: "ipa_nobody" }),
    refusal("servers.ipPool.notAssigned"),
  );
  await pooled();
  const { assignmentId } = await assign();
  await settled();
  during.unbind = async () => {
    throw new Error("the server is offline");
  };
  await assert.rejects(run("ip.release", { assignmentId }), /offline/);
  const [row] = await db.select().from(ipAssignments);
  assert.equal(row!.releasedAt, null);
});

test("the pool reads for the extension as in Settings, and ip.pool.set is on record", async () => {
  await pooled();
  await assign();
  assert.deepEqual(
    await run("ip.pool.read", { serverId: SERVER_1 }),
    await staff(() => serverAddressPool(SERVER_1)),
  );
  const [entry] = await db.select().from(activities);
  assert.deepEqual(
    [entry!.messageKey, entry!.actor],
    ["instance.ipPoolSet", "hosting"],
  );
});

test("ip.history finds an address by who held it, newest first", async () => {
  await pooled();
  const { assignmentId } = await assign({ billingClientRef: "client-42" });
  await settled();
  const rows = await run("ip.history", { address: GONE });
  assert.deepEqual(
    rows.map((r) => [r.id, r.teamId, r.billingClientRef]),
    [[assignmentId, TEAM_A, "client-42"]],
  );
  assert.deepEqual(await run("ip.history", { address: "203.0.113.99" }), []);
});
