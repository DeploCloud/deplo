import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  instanceInputs,
  type InstanceInput,
  type InstanceOutputs,
} from "@deplocloud/sdk/manifest";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { apps } from "../../db/schema/control-plane/apps";
import {
  appPreviews,
  deployments,
} from "../../db/schema/control-plane/deployments";
import { domains } from "../../db/schema/control-plane/domains";
import { teams } from "../../db/schema/control-plane/identity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import {
  ipAssignments,
  serverIpAddresses,
} from "../../db/schema/control-plane/network";
import { SINGLE_APP_CEILING } from "../../capabilities";
import {
  __resetQueueForTest,
  __setRunnerForTest,
} from "../../deploy/deploy-queue";
import { V1Error } from "../../extensions/host/v1";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { seedApp, seedPreview, seedServer } from "../app-graph-test-helpers";
import {
  __resetDnsResolve4ForTest,
  __setDnsResolve4ForTest,
} from "../domains/dns-check";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { relocateAppOffServer } from "../apps/source";
import { withKeyedLock } from "../keyed-mutex";
import { writeTeamQuota } from "../quotas/quota";
import { writeTeamCeiling } from "../team-lifecycle/ceiling";
import { lifecycleLock, teamState } from "../team-lifecycle/suspension";
import { appActions } from "./apps";
import { fakeCatalog } from "./catalog-test-helpers";
import { assertOnlyItsBadge } from "./gate-test-helpers";
import { seedProfile, withInstanceBadge } from "./instance-test-helpers";

const STAFF = "user_staff";
const ANNA = { id: STAFF, name: "Anna" };
const T0 = "2026-12-01T00:00:00.000Z";
const SECRET = "sk-never-answered";

let db: TestDb;
let pg: PGlite;
let calls: string[] = [];
let held: Promise<void> | null = null;
const catalog = fakeCatalog({
  plain: {},
  ports: {
    compose:
      'services:\n  web:\n    image: acme/web:1\n    ports: ["5432:5432"]\n',
  },
  folder: {
    compose:
      'services:\n  web:\n    image: acme/web:1\n    volumes: ["/:/h"]\n',
  },
  keyed: {
    inputs: [
      { env: "API_KEY", label: "API key", help: "Your key.", secret: true },
    ],
  },
});

/** Runs an action as the Executor does, on the badge of the team its input lands in. */
const run = <A extends keyof typeof appActions>(
  action: A,
  input: InstanceInput<A>,
): Promise<InstanceOutputs[A]> =>
  withInstanceBadge(
    action,
    () =>
      appActions[action](instanceInputs[action].parse(input) as never, {
        actor: "Anna via hosting",
        userId: STAFF,
        slug: "hosting",
      }),
    { teamId: TEAM_A, clicker: ANNA },
  );

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setRunnerForTest(async () => {});
  __setDnsResolve4ForTest(async () => []);
  __setAgentConnectorForTest(async () => {
    const act = (what: string) => async (slug: string) => {
      await held;
      calls.push(`${what} ${slug}`);
      return { ok: true, error: "" };
    };
    return {
      hello: async () => ({ capabilities: [] }),
      stopStack: act("stop"),
      startStack: act("start"),
      readStack: async () => ({ exists: false, yaml: "" }),
      listInstances: async () => [],
      close() {},
    } as unknown as AgentConnection;
  });
});
after(async () => {
  catalog.restore();
  __resetQueueForTest();
  __resetDnsResolve4ForTest();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(() => seed("hosting"));

async function seed(profile: "standard" | "hosting") {
  calls = [];
  held = null;
  await truncateAll(pg);
  await seedProfile(profile);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
    ],
  });
  await seedServer(db, "srv_1", { provisioned: true });
  await seedServer(db, "srv_2", { provisioned: true });
}

const live = () =>
  seedApp(db, {
    id: "prj_web",
    slug: "web",
    status: "active",
    serverId: "srv_1",
  });
const row = async (id = "prj_web") =>
  (await db.select().from(apps).where(eq(apps.id, id)))[0]!;
// What an answered action still does ends when it gives the team's lock back.
const settled = () => withKeyedLock(lifecycleLock(TEAM_A), async () => {});
const refusal = (key: string) => (e: unknown) =>
  (e as { key?: string }).key === key;
const provision = (
  templateSlug: string,
  over: Partial<InstanceInput<"apps.provision_template">> = {},
) => run("apps.provision_template", { teamId: TEAM_A, templateSlug, ...over });
const giveAddress = async () => {
  await db.insert(serverIpAddresses).values({
    serverId: "srv_1",
    address: "203.0.113.20",
    kind: "dedicated",
    createdAt: T0,
  });
  await db.insert(ipAssignments).values({
    id: "ipa_1",
    serverId: "srv_1",
    address: "203.0.113.20",
    teamId: TEAM_A,
    teamName: "Alpha",
    assignedBy: "x",
    assignedAt: T0,
  });
};

test("every App action refuses whoever is not on its own badge", () =>
  assertOnlyItsBadge(appActions, { admin: STAFF, teamId: TEAM_B }));

test("apps.provision_template creates an idle App on the chosen server", async () => {
  const app = await provision("plain", { serverId: "srv_2", name: "Shop" });
  const saved = await row(app.id);
  assert.deepEqual(
    [app.name, app.teamId, app.status, saved.serverId],
    ["Shop", TEAM_A, "stopped", "srv_2"],
  );
  assert.equal(await db.$count(deployments), 0, "nothing is deployed");
  assert.deepEqual(
    [saved.createdByUserId, saved.createdByExtension],
    [null, "hosting"],
  );
});

test("apps.provision_template works when the instance has its own domain zone", async () => {
  await db
    .update(instanceSettings)
    .set({ generatedDomainZone: "apps.acme.com" });
  const app = await provision("plain");
  const names = (await db.select().from(domains)).map((d) => d.name);
  assert.equal(names.length, 2);
  for (const name of names) assert.match(name, /\.apps\.acme\.com$/);
  assert.equal(app.url, null, "until its first deploy");
});

test("hosting: a template that publishes a port needs the team's address first, then passes", async () => {
  await assert.rejects(
    provision("ports"),
    refusal("apps.ports.needsDedicatedIp"),
  );
  assert.equal(await db.$count(apps), 0);
  await giveAddress();
  assert.equal(
    (await provision("ports", { serverId: "srv_1" })).status,
    "stopped",
  );
});

test("standard: an extension alone still cannot publish a port", async () => {
  await seed("standard");
  await giveAddress();
  await assert.rejects(provision("ports"), refusal("auth.unauthorized"));
  assert.equal(await db.$count(apps), 0);
});

test("a template that mounts a host folder is refused", async () => {
  await assert.rejects(provision("folder"));
  assert.equal(await db.$count(apps), 0);
});

test("a missing template input is refused by name, a given one never comes back", async () => {
  await assert.rejects(
    provision("keyed"),
    (e: { key?: string; message: string }) =>
      e.key === "apps.templateInputsMissing" && /API_KEY/.test(e.message),
  );
  const app = await provision("keyed", { inputs: { API_KEY: SECRET } });
  assert.doesNotMatch(JSON.stringify(app), new RegExp(SECRET));
});

test("apps.provision_template into a team that is gone is refused", async () => {
  await assert.rejects(
    provision("plain", { teamId: "team_nobody" }),
    refusal("teams.notFound"),
  );
});

test("apps.move_server moves the App of a ceilinged team", async () => {
  await live();
  await writeTeamCeiling(TEAM_A, SINGLE_APP_CEILING, { actor: "x" });
  assert.deepEqual(
    await run("apps.move_server", { appId: "prj_web", serverId: "srv_2" }),
    { accepted: true },
  );
  assert.equal((await row()).serverId, "srv_2");
  const [queued] = await db.select().from(deployments);
  assert.equal(queued?.appId, "prj_web", "the move is that deploy");
});

test("hosting: a server with no room for the team's plan takes no moved App, and nothing has changed", async () => {
  await live();
  await seedApp(db, {
    id: "prj_other",
    slug: "other",
    teamId: TEAM_B,
    serverId: "srv_2",
  });
  await writeTeamQuota(TEAM_B, { memoryMb: 6000 }, { actor: "x" });
  await writeTeamQuota(TEAM_A, { memoryMb: 6000 }, { actor: "x" });
  await seedPreview(db, {
    id: "prv_1",
    appId: "prj_web",
    prNumber: 1,
    status: "active",
  });
  const preview = () => db.select().from(appPreviews);
  const before = await preview();
  await assert.rejects(
    run("apps.move_server", { appId: "prj_web", serverId: "srv_2" }),
    refusal("teams.quota.noRoom"),
  );
  assert.equal((await row()).serverId, "srv_1");
  assert.equal(await db.$count(deployments), 0);
  assert.deepEqual(await preview(), before, "its preview still runs");
  // The staff take a server away: its Apps leave it, room or not.
  await relocateAppOffServer("prj_web", "srv_2", ANNA, "server removed");
  assert.equal((await row()).serverId, "srv_2");
});

test("suspend and reactivate answer before the server has done anything", async () => {
  await live();
  for (const [action, suspended, did] of [
    ["apps.suspend", true, "stop web"],
    ["apps.reactivate", false, "start web"],
  ] as const) {
    calls = [];
    let free = () => {};
    held = new Promise((r) => (free = r));
    assert.deepEqual(await run(action, { appId: "prj_web" }), {
      accepted: true,
    });
    assert.equal(Boolean((await row()).suspendedAt), suspended);
    assert.deepEqual(calls, []);
    free();
    await settled();
    assert.deepEqual(calls, [did]);
  }
  const said = await db.select().from(activities);
  assert.deepEqual(
    said.map((a) => [a.messageKey, a.actor, a.actorExtension]),
    [
      ["apps.suspended", "Anna", "hosting"],
      ["apps.reactivated", "Anna", "hosting"],
    ],
  );
});

test("apps.close answers its date before anything stops, keeps it, and cancels", async () => {
  await live();
  let free = () => {};
  held = new Promise((r) => (free = r));
  const closing = await run("apps.close", { appId: "prj_web", graceDays: 3 });
  assert.equal((await row()).terminateAfter, closing.closesAt);
  assert.deepEqual(calls, []);
  free();
  await settled();
  assert.deepEqual(
    await run("apps.close", { appId: "prj_web", graceDays: 30 }),
    closing,
  );
  assert.deepEqual(await run("apps.cancel_close", { appId: "prj_web" }), {
    accepted: true,
  });
  const after = await row();
  assert.equal(after.terminateAfter, null);
  assert.ok(after.suspendedAt, "a kept App stays suspended");
});

test("apps.close never takes an instance admin's last team with its last App", async () => {
  await seedApp(db, { id: "prj_b", slug: "b", teamId: TEAM_B });
  await db
    .update(teams)
    .set({ deleteWhenEmpty: true })
    .where(eq(teams.id, TEAM_B));
  const close = () => run("apps.close", { appId: "prj_b", graceDays: 0 });
  await assert.rejects(close(), refusal("teams.closing.adminOnlyTeam"));
  assert.equal((await row("prj_b")).terminateAfter, null);
  await seedApp(db, { id: "prj_c", slug: "c", teamId: TEAM_B });
  assert.ok((await close()).accepted, "the team keeps its other App");
  await withKeyedLock(lifecycleLock(TEAM_B), async () => {});
  assert.equal((await teamState(TEAM_B)).terminateAfter, null);
});

test("a refusal comes back at once", async () => {
  for (const [action, input] of [
    ["apps.suspend", {}],
    ["apps.reactivate", {}],
    ["apps.close", {}],
    ["apps.cancel_close", {}],
    ["apps.move_server", { serverId: "srv_2" }],
  ] as const)
    await assert.rejects(
      run(action, { appId: "prj_nobody", ...input } as never),
      refusal("apps.notFound"),
      action,
    );
  await live();
  await run("apps.close", { appId: "prj_web" });
  await assert.rejects(
    run("apps.reactivate", { appId: "prj_web" }),
    refusal("apps.closing.cancelFirst"),
  );
  await assert.rejects(
    run("apps.move_server", { appId: "prj_web", serverId: "srv_2" }),
    "a suspended App only reads",
  );
});

test("the App's pay link is kept, replaced or removed while it stays suspended", async () => {
  await live();
  const suspend = (payUrl?: string | null) =>
    run("apps.suspend", { appId: "prj_web", payUrl });
  await suspend("https://pay.example.com/a");
  await settled();
  calls = [];
  for (const [given, stored] of [
    [undefined, "https://pay.example.com/a"],
    ["https://pay.example.com/b", "https://pay.example.com/b"],
    [null, null],
  ] as const) {
    await suspend(given);
    assert.equal((await row()).suspendedPayUrl, stored);
  }
  assert.deepEqual(calls, []);
});

test("a template that does not exist is a refusal", () =>
  assert.rejects(
    provision("nothing"),
    (e) => !(e instanceof V1Error) && refusal("apps.templateUnavailable")(e),
  ));
