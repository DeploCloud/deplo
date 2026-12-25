import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import {
  appPorts,
  apps as appsTable,
} from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { deploymentLogs } from "../../db/schema/control-plane/deployments";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { runDeploymentGuarded } from "../../deploy/build/deploy-run";
import { rerouteApp } from "../../deploy/build/reroute";
import { REROUTE_SERVICES_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { startApp } from "../apps/lifecycle";
import { redeployDatabase, setDatabaseRunning } from "../databases/lifecycle";
import { rerouteDatabase } from "../databases/stack";
import { suspendTeam } from "../team-lifecycle/suspension";
import { retryPendingStops } from "../team-lifecycle/sweep";
import {
  seedDeployment,
  seedServer,
  SERVER_1,
} from "../app-graph-test-helpers";
import { TEAM_A } from "../identity-test-helpers";
import {
  agentCapabilities,
  asOwner,
  blockedBy,
  broughtUp,
  calls,
  COMPOSE,
  db,
  deployed,
  deploys,
  during,
  failedRelease,
  give,
  giveToB,
  GONE,
  LEFT,
  markOf,
  release,
  releaseFixture,
  SERVER_2,
  setWeb,
  staff,
  stopRefused,
  upFails,
} from "./release-ports-test-helpers";

releaseFixture();

const setStack = (patch: Partial<typeof appsTable.$inferInsert>) =>
  db.update(appsTable).set(patch).where(eq(appsTable.id, "prj_stack"));

const about = (slug: string) => calls.filter((c) => c.endsWith(` ${slug}`));

const onlyStack = { apps: ["prj_stack"], databases: [] };

for (const fails of [true, false])
  test(`a stack file that already says what the release renders is applied all the same, and ${fails ? "holds the address while that fails" : "frees it once that succeeds"}`, async () => {
    const gone = await give(GONE);
    await rerouteApp("prj_stack");
    await setStack({
      compose: COMPOSE.replace(/ {4}ports:\n( {6}- .*\n)+/, ""),
    });
    upFails.add("stack");
    await assert.rejects(rerouteApp("prj_stack"));
    assert.ok(!deployed.stack!.includes(GONE), "the port is off the file only");
    if (!fails) upFails.clear();
    calls.length = 0;
    await release(gone);
    assert.deepEqual(about("stack"), ["reroute stack"]);
    if (fails) {
      assert.deepEqual(await markOf(gone), onlyStack);
      await assert.rejects(giveToB(), blockedBy(/^prj_stack$/));
    } else {
      assert.equal(await markOf(gone), null);
      await giveToB();
    }
  });

test("a Deplo that stops halfway through a release leaves the address held", async () => {
  const gone = await give(GONE);
  await give(LEFT);
  const rows = () =>
    db.select().from(ipAssignments).where(eq(ipAssignments.id, gone));
  let halfway: Awaited<ReturnType<typeof rows>> = [];
  during.reroute = async () => {
    if (!halfway.length) halfway = await rows();
  };
  await release(gone);
  assert.ok(halfway[0]!.releasedAt);
  assert.deepEqual(halfway[0]!.portsLeftOn?.apps.toSorted(), [
    "prj_stack",
    "prj_web",
  ]);
  assert.deepEqual(halfway[0]!.portsLeftOn?.databases, ["db_main"]);
  assert.equal(await markOf(gone), null, "all of them moved in the end");

  await db
    .update(ipAssignments)
    .set({ portsLeftOn: halfway[0]!.portsLeftOn })
    .where(eq(ipAssignments.id, gone));
  await assert.rejects(giveToB(), blockedBy(/prj_web/));
});

test("a release that cannot leave the server marks nothing", async () => {
  const gone = await give(GONE);
  during.unbind = async () => {
    throw new Error("still in use");
  };
  await assert.rejects(release(gone));
  const [row] = await db
    .select()
    .from(ipAssignments)
    .where(eq(ipAssignments.id, gone));
  assert.equal(row!.releasedAt, null);
  assert.equal(row!.portsLeftOn, null);
});

test("an App that never had a port on the address is not applied again, and does not hold it", async () => {
  await db.delete(appPorts);
  deployed.web = deployed.web!.replaceAll(GONE, LEFT);
  const gone = await give(GONE);
  calls.length = 0;
  await release(gone);
  assert.deepEqual(about("web"), []);
  assert.equal(await markOf(gone), null);
});

for (const w of [
  {
    what: "an App",
    slug: "web",
    stop: () => setWeb({ status: "idle" }),
    start: () => startApp("prj_web"),
    reroute: () => rerouteApp("prj_web"),
  },
  {
    what: "a database",
    slug: "db-main",
    stop: () => db.update(databasesTable).set({ status: "stopped" }),
    start: () => setDatabaseRunning("db_main", true),
    reroute: () => rerouteDatabase("db_main"),
  },
])
  test(`${w.what} stopped at the release never comes back as it was, not even at a second Start`, async () => {
    const gone = await give(GONE);
    await give(LEFT);
    await w.reroute();
    await w.stop();
    await release(gone);
    assert.equal(await markOf(gone), null, "stopped, it holds nothing");
    await giveToB();

    upFails.add(w.slug);
    calls.length = 0;
    await assert.rejects(asOwner(w.start));
    assert.deepEqual(about(w.slug), [`reroute ${w.slug}`]);
    assert.ok(!deployed[w.slug]!.includes(GONE), "the file is the new one");

    calls.length = 0;
    await assert.rejects(asOwner(w.start));
    assert.deepEqual(about(w.slug), [`reroute ${w.slug}`]);

    upFails.clear();
    calls.length = 0;
    await asOwner(w.start);
    assert.equal(about(w.slug)[0], `reroute ${w.slug}`);

    calls.length = 0;
    assert.equal(await w.reroute(), "unchanged");
    assert.deepEqual(calls, [], "routing alone keeps the shortcut");
  });

test("with no address ever released, Start applies nothing that did not change", async () => {
  await rerouteApp("prj_web");
  await rerouteDatabase("db_main");
  await setWeb({ status: "idle" });
  await db.update(databasesTable).set({ status: "stopped" });
  calls.length = 0;
  await asOwner(() => startApp("prj_web"));
  await asOwner(() => setDatabaseRunning("db_main", true));
  assert.deepEqual(calls, ["start web", "start db-main"]);
});

const savedFlags = async () =>
  (
    await db
      .select({ flags: appsTable.composeUpArgs })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_stack"))
  )[0]!.flags;

const FLAGS = "--timeout 10 --no-recreate --wait web";
const KEPT = ["--timeout", "10", "--wait"];

const sent = async (run: () => Promise<unknown>) => {
  broughtUp.length = 0;
  await run();
  return broughtUp.find((b) => b.slug === "stack")?.composeUpArgs;
};

const deploy = async (id: string) => {
  agentCapabilities.push(
    "deploy.network",
    "deploy.compose.multi",
    "deploy.compose-args",
  );
  await seedDeployment(db, { id, appId: "prj_stack", status: "queued" });
  await runDeploymentGuarded(id);
  const said = (
    await db
      .select({ text: deploymentLogs.text })
      .from(deploymentLogs)
      .where(eq(deploymentLogs.deploymentId, id))
  ).filter((l) => l.text.startsWith("Left out"));
  return {
    flags: deploys.at(-1)!.composeUpArgs,
    said: said.map((l) => /\((.*?)\)/.exec(l.text)?.[1]),
  };
};

test("an apply a release needs leaves out the compose flags that can keep an old container; any other sends them all", async () => {
  agentCapabilities.push(REROUTE_SERVICES_CAPABILITY);
  await setStack({ composeUpArgs: FLAGS });
  const gone = await give(GONE);
  assert.deepEqual(
    await sent(() => rerouteApp("prj_stack")),
    FLAGS.split(" "),
    "nothing was released yet",
  );
  upFails.add("stack");
  assert.deepEqual(await sent(() => release(gone)), KEPT);
  assert.deepEqual(await markOf(gone), onlyStack);
  upFails.clear();
  assert.deepEqual(await sent(() => rerouteApp("prj_stack")), KEPT, "marked");
  await setStack({ status: "idle" });
  assert.deepEqual(
    await sent(() => asOwner(() => startApp("prj_stack"))),
    KEPT,
  );
  await setStack({ compose: COMPOSE.replace("nginx", "nginx:2") });
  assert.deepEqual(
    await sent(() => rerouteApp("prj_stack")),
    FLAGS.split(" "),
    "routing on an unmarked App",
  );
  assert.equal(await savedFlags(), FLAGS);
});

test("a deploy of an App that holds an address leaves them out too, and its log names them", async () => {
  await setStack({ composeUpArgs: FLAGS });
  const gone = await failedRelease("stack");
  assert.deepEqual(await markOf(gone), onlyStack);
  assert.deepEqual(await deploy("dpl_1"), {
    flags: KEPT,
    said: ["--no-recreate web"],
  });
  assert.equal(await markOf(gone), null);
  assert.equal(await savedFlags(), FLAGS);
});

test("so does a deploy of a stopped App that holds nothing, once its team gave an address back", async () => {
  await setStack({ composeUpArgs: FLAGS });
  const gone = await give(GONE);
  await rerouteApp("prj_stack");
  await setStack({ status: "idle" });
  await release(gone);
  assert.equal(await markOf(gone), null);
  assert.deepEqual(await deploy("dpl_1"), {
    flags: KEPT,
    said: ["--no-recreate web"],
  });
});

test("a deploy in a team that never gave an address back sends them as saved", async () => {
  await setStack({ composeUpArgs: FLAGS });
  await give(GONE);
  assert.deepEqual(await deploy("dpl_1"), {
    flags: FLAGS.split(" "),
    said: [],
  });
});

test("a forced deploy with nothing to leave out sends the flags as saved, and its log says nothing", async () => {
  const flags = "--pull missing --build";
  await setStack({ composeUpArgs: flags });
  await failedRelease("stack");
  assert.deepEqual(await deploy("dpl_1"), {
    flags: flags.split(" "),
    said: [],
  });
});

const onlyWebMark = { apps: ["prj_web"], databases: [] };
const onlyMain = { apps: [], databases: ["db_main"] };

for (const [what, apply] of [
  ["Redeploy", () => asOwner(() => redeployDatabase("db_main"))],
  ["a reroute", () => rerouteDatabase("db_main")],
] as const)
  test(`${what} of a database rendered before the release does not free the address`, async () => {
    const gone = await give(GONE);
    await give(LEFT);
    // The release lands while the stack it was rendered with, on the old address, comes up.
    during.reroute = async () => {
      delete during.reroute;
      await db
        .update(ipAssignments)
        .set({ releasedAt: new Date().toISOString(), portsLeftOn: onlyMain })
        .where(eq(ipAssignments.id, gone));
    };
    await apply();
    assert.deepEqual(await markOf(gone), onlyMain);
    await asOwner(() => redeployDatabase("db_main"));
    assert.equal(await markOf(gone), null);
  });

const upArgs = () =>
  broughtUp.filter((b) => b.slug === "db-main").map((b) => b.composeUpArgs);

test("a release recreates a database only when its stack changes, and still applies one that did not", async () => {
  await give(LEFT);
  const spare = await give(GONE);
  await rerouteDatabase("db_main");
  broughtUp.length = 0;
  await release(spare);
  assert.deepEqual(upArgs(), [[]], "its port stays where it was");
  assert.equal(await markOf(spare), null);

  const [held] = await db
    .select()
    .from(ipAssignments)
    .where(eq(ipAssignments.address, LEFT));
  broughtUp.length = 0;
  await release(held!.id);
  assert.deepEqual(upArgs(), [["--force-recreate"]], "its port moves");
});

test("the first Start after a release recreates a database, as before", async () => {
  const gone = await give(GONE);
  await release(gone);
  await db.update(databasesTable).set({ status: "stopped" });
  broughtUp.length = 0;
  await asOwner(() => setDatabaseRunning("db_main", true));
  assert.deepEqual(upArgs(), [["--force-recreate"]]);
});

const noPorts = (yaml: string) => yaml.replace(/ {4}ports:\n( {6}- .*\n)+/, "");
const WORKER = "services:\n  api:\n    image: nginx\n";

for (const c of [
  {
    when: "its stop failed",
    set: async () => {
      stopRefused.add("web");
      stopRefused.add("stack");
      await staff(() => suspendTeam(TEAM_A));
    },
  },
  {
    when: "it is moving away",
    set: async () => {
      await seedServer(db, SERVER_2, { provisioned: true });
      await db
        .update(appsTable)
        .set({ serverId: SERVER_2, migrateFromServerId: SERVER_1 });
    },
  },
  {
    when: "it is stopped and restarts always",
    policy: "always",
    set: async () => void (await db.update(appsTable).set({ status: "idle" })),
  },
])
  test(`a file that no longer names the address is not trusted when ${c.when}, unless the App never had ports`, async () => {
    const gone = await give(GONE);
    // What a failed apply leaves: the new file, over the old containers.
    deployed.web = deployed
      .web!.replaceAll(GONE, LEFT)
      .replace(/restart: .*/, `restart: ${c.policy ?? "unless-stopped"}`);
    deployed.stack = WORKER + `    restart: ${c.policy ?? "no"}\n`;
    await setStack({ compose: noPorts(COMPOSE) });
    await c.set();
    await release(gone);
    assert.deepEqual((await markOf(gone))?.apps.toSorted(), [
      "prj_stack",
      "prj_web",
    ]);
    await assert.rejects(giveToB(), blockedBy(/prj_web/));
  });

for (const c of ["its stop failed", "it is moving away"])
  test(`an App with no ports and no compose file holds nothing when ${c}`, async () => {
    await db.delete(appPorts);
    await db.delete(appsTable).where(eq(appsTable.id, "prj_stack"));
    await db.delete(databasesTable);
    deployed.web = noPorts(deployed.web!);
    const gone = await give(GONE);
    if (c === "its stop failed") {
      stopRefused.add("web");
      await staff(() => suspendTeam(TEAM_A));
    } else {
      await seedServer(db, SERVER_2, { provisioned: true });
      await setWeb({ serverId: SERVER_2, migrateFromServerId: SERVER_1 });
    }
    await release(gone);
    assert.equal(await markOf(gone), null);
    await giveToB();
  });

test("a late stop frees the address of an App that never had ports", async () => {
  await db.delete(appPorts);
  deployed.web = noPorts(deployed.web!);
  const gone = await give(GONE);
  stopRefused.add("web");
  await staff(() => suspendTeam(TEAM_A));
  await release(gone);
  // As a release that stopped halfway leaves it.
  await db
    .update(ipAssignments)
    .set({ portsLeftOn: onlyWebMark })
    .where(eq(ipAssignments.id, gone));
  stopRefused.clear();
  await retryPendingStops();
  assert.equal(await markOf(gone), null);
});
