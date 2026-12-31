import { test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { completePendingAppMigration } from "./server-move";
import { acceptDataCopyLoss } from "../data-copy";
import { startDeployment } from "../../deploy/build/deploy-start";
import { reconcileInFlightDeployments } from "../../deploy/build/restart-recovery";
import {
  APP,
  REAL,
  SINGLE_YAML,
  SLUG,
  SRV_A,
  SRV_B,
  SRV_C,
  T0,
  T1,
  VOL,
  WRITTEN,
  asOwner,
  collect,
  db,
  fleet,
  host,
  latestDeployment,
  pendingMove,
  pendingStackMove,
  quiet,
  row,
  serverMoveFixture,
  teardownsQueuedOn,
} from "./server-move-test-helpers";

serverMoveFixture();

test("a move that also deploys a newer commit puts its files over the copied folders", async () => {
  const { A, B } = await pendingStackMove("c1", "c2");
  assert.equal(await completePendingAppMigration(APP, SRV_B, quiet), "done");
  const copied = B.calls.indexOf(`importCheckout:${SLUG}`);
  assert.ok(copied >= 0 && B.calls.indexOf("checkout:c2") > copied);
  assert.ok(B.calls.indexOf(`start:${SLUG}`) > B.calls.indexOf("checkout:c2"));
  assert.equal(A.stackYaml, null);
});

test("a newer commit that cannot be checked out there rolls the move back, the folders intact", async () => {
  const { A, B } = await pendingStackMove("c1", "c2");
  B.fail.checkout = "no access";
  assert.equal(
    await completePendingAppMigration(APP, SRV_B, quiet),
    "rolled-back",
  );
  assert.equal(A.running, true);
  assert.ok(A.checkout?.equals(WRITTEN));
  assert.equal((await row()).serverId, SRV_A);
});

test("folders that cannot follow a new archive stay on the old server, its stack stopped and kept", async () => {
  const { A, B } = await pendingStackMove("", "");
  await db
    .update(appsTable)
    .set({
      source: "upload",
      repoProvider: null,
      repoUrl: null,
      repoRepo: null,
      uploadId: "upl_2",
      uploadUploadedAt: T1,
    })
    .where(eq(appsTable.id, APP));
  const lines: string[] = [];
  const outcome = await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.equal(outcome, "done", lines.join("\n"));
  assert.equal(B.running, true);
  assert.equal(A.running, false);
  assert.ok(A.checkout?.equals(WRITTEN), "nothing there is removed");
  assert.deepEqual(await teardownsQueuedOn(SRV_A), []);
  assert.ok(
    lines.some((l) => /folder \.\/data .* stays on srv_1/.test(l)),
    lines.join("\n"),
  );
});

test("a restart during the build of a move starts the app again where its data is", async () => {
  await pendingMove();
  await latestDeployment("building");
  const A = host({ stackYaml: SINGLE_YAML, volumes: new Map([[VOL, REAL]]) });
  fleet({ [SRV_A]: A, [SRV_B]: host() });
  await reconcileInFlightDeployments();
  for (let i = 0; i < 100 && !A.running; i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.equal(A.running, true);
  for (let i = 0; i < 100 && (await row()).migrateFromServerId; i++)
    await new Promise((r) => setTimeout(r, 10));
  const r = await row();
  assert.deepEqual([r.serverId, r.migrateFromServerId], [SRV_A, null]);
});

test("a failed copy rolls the move back: the app is on its old server, running, and the new stack is gone", async () => {
  await pendingMove();
  await db
    .update(appsTable)
    .set({
      buildServerId: SRV_B,
      productionUrl: "https://mv-word-0a000002.deplo.site",
    })
    .where(eq(appsTable.id, APP));
  const dom = {
    appId: APP,
    status: "valid",
    isPrimary: false,
    ssl: false,
    createdAt: T0,
  };
  await db.insert(domainsTable).values([
    {
      ...dom,
      id: "dom_1",
      name: "mv-word-0a000002.deplo.site",
      isPrimary: true,
      source: "auto",
    },
    { ...dom, id: "dom_2", name: "typed-0a000002.deplo.site" },
    {
      ...dom,
      id: "dom_3",
      name: "www.acme.com",
      redirectTo: "typed-0a000002.deplo.site",
    },
  ]);
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host({
    stackYaml: SINGLE_YAML,
    running: true,
    fail: { import: "disk full" },
  });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  const lines: string[] = [];
  const outcome = await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.equal(outcome, "rolled-back");
  const r = await row();
  assert.equal(r.serverId, SRV_A);
  assert.equal(r.migrateFromServerId, null);
  assert.equal(r.status, "active");
  assert.equal(r.buildServerId, SRV_A, "the build server followed it back");
  assert.equal(r.productionUrl, "https://mv-word-0a000001.deplo.site");
  const doms = await db.select().from(domainsTable).orderBy(domainsTable.id);
  assert.deepEqual(
    doms.map((d) => [d.name, d.redirectTo]),
    [
      ["mv-word-0a000001.deplo.site", null],
      ["typed-0a000001.deplo.site", null],
      ["www.acme.com", "typed-0a000001.deplo.site"],
    ],
    "the names on the server's address too, generated or typed",
  );
  assert.equal(A.running, true, "the old stack was started again");
  assert.ok(A.volumes.get(VOL)?.equals(REAL), "and its data is untouched");
  assert.equal(B.stackYaml, null, "the half-built new stack is gone");
  assert.match(lines.at(-1)!, /rolled back.*still on srv_1/);
  assert.equal(
    lines.some((l) => /move the app back/.test(l)),
    false,
    "no advice that would copy the empty side over the full one",
  );
});

test("an unreachable old server holds the move: stopped on the new server, blocked, retried by the next deploy", async () => {
  await pendingMove();
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({
    [SRV_A]: host({ fail: { dial: "connect ECONNREFUSED" } }),
    [SRV_B]: B,
  });
  const outcome = await completePendingAppMigration(APP, SRV_B, quiet);
  assert.equal(outcome, "held");
  const r = await row();
  assert.equal(r.serverId, SRV_B, "nothing to go back to");
  assert.equal(
    r.migrateFromServerId,
    SRV_A,
    "the marker survives: A still has the data",
  );
  assert.match(r.dataCopyError, /srv_1 could not be reached/);
  assert.equal(r.status, "error");
  assert.equal(
    B.running,
    false,
    "not serving an empty app as if nothing happened",
  );

  await assert.doesNotReject(() =>
    asOwner(() => startDeployment(APP, { creator: "o" })),
  );
  await db
    .update(appsTable)
    .set({ migrateFromServerId: null })
    .where(eq(appsTable.id, APP));
  await assert.rejects(
    () => asOwner(() => startDeployment(APP, { creator: "o" })),
    /did not come across/,
  );
});

test("accepting the loss of a held move ends it and queues the old host's stack for teardown", async () => {
  await pendingMove();
  fleet({
    [SRV_A]: host({ fail: { dial: "down" } }),
    [SRV_B]: host({ stackYaml: SINGLE_YAML }),
  });
  await completePendingAppMigration(APP, SRV_B, quiet);
  await asOwner(() => acceptDataCopyLoss({ kind: "app", id: APP }));
  const r = await row();
  assert.equal(r.dataCopyError, "");
  assert.equal(r.migrateFromServerId, null);
  assert.equal((await teardownsQueuedOn(SRV_A)).length, 1);
});

test("a retry after a hold copies the data once the old server answers", async () => {
  await pendingMove();
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
    fail: { dial: "down" },
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  assert.equal(await completePendingAppMigration(APP, SRV_B, quiet), "held");
  A.fail = {};
  assert.equal(await completePendingAppMigration(APP, SRV_B, quiet), "done");
  const r = await row();
  assert.equal(
    r.dataCopyError,
    "",
    "the hold is lifted by the copy that worked",
  );
  assert.equal(r.migrateFromServerId, null);
  assert.ok(B.volumes.get(VOL)?.equals(REAL));
});

test("a deploy that lands on a server the app has since left removes its stray stack and copies nothing", async () => {
  await pendingMove({ to: SRV_C });
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host({ stackYaml: SINGLE_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B, [SRV_C]: host({ stackYaml: SINGLE_YAML }) });
  const outcome = await completePendingAppMigration(APP, SRV_B, quiet);
  assert.equal(outcome, "nothing");
  assert.equal(B.stackYaml, null, "the stray stack on B is gone");
  assert.deepEqual(A.calls, [], "A was not touched");
  assert.equal(
    (await row()).migrateFromServerId,
    SRV_A,
    "the move is still pending",
  );
});

test("a deploy that finishes on the old server after the move keeps the data the move will copy", async () => {
  await pendingMove();
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host();
  fleet({ [SRV_A]: A, [SRV_B]: B });
  const outcome = await completePendingAppMigration(APP, SRV_A, quiet);
  assert.equal(outcome, "nothing");
  assert.ok(A.volumes.get(VOL)?.equals(REAL), "the old host keeps its data");
  assert.notEqual(A.stackYaml, null, "the old stack is left for the copy");
  assert.equal((await row()).migrateFromServerId, SRV_A);
});

test("a move re-targeted while its data copies keeps the old server's data and stack", async () => {
  await pendingMove();
  const A = host({
    stackYaml: SINGLE_YAML,
    running: true,
    volumes: new Map([[VOL, REAL]]),
  });
  const B = host({
    stackYaml: SINGLE_YAML,
    running: true,
    onImport: async () => {
      await db
        .update(appsTable)
        .set({ serverId: SRV_C })
        .where(eq(appsTable.id, APP));
    },
  });
  fleet({ [SRV_A]: A, [SRV_B]: B, [SRV_C]: host() });
  const lines: string[] = [];
  const outcome = await completePendingAppMigration(APP, SRV_B, collect(lines));
  assert.equal(outcome, "nothing");
  assert.ok(A.volumes.get(VOL)?.equals(REAL), "the old host keeps its data");
  assert.notEqual(A.stackYaml, null, "the old stack stays for the next copy");
  assert.equal(A.running, true, "and runs until then");
  assert.equal(B.calls.includes(`start:${SLUG}`), false, B.calls.join());
  assert.equal((await row()).migrateFromServerId, SRV_A);
  assert.ok(
    lines.some((l) => /moved again/.test(l)),
    lines.join("\n"),
  );
});
