import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { eq } from "drizzle-orm";
import { decryptSecret } from "../../crypto";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { envVars as envVarsTable } from "../../db/schema/control-plane/env-vars";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { ALL_CAPABILITIES } from "../../types/identity";
import { getMigrationRun } from "./run-queries";
import { writeTeamCeiling } from "../team-lifecycle/ceiling";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { SERVER_1 } from "../app-graph-test-helpers";
import { seedDatabase, settleProvisioning } from "../backup-test-helpers";
import { importMigrationProject } from "./project-import";
import { beginMigration } from "./run-lifecycle";
import { scanMigrationSource } from "./scan";
import {
  URL_BASE,
  CONNECT,
  source,
  asOwner,
  importProject,
  provisionServer1,
  grantExposePorts,
  dbRowOf,
  notesOf,
  openMigrationHarness,
  closeMigrationHarness,
  resetMigrationHarness,
} from "./migration-import-test-helpers";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  await openMigrationHarness(db);
});

after(() => closeMigrationHarness(db, pg));

beforeEach(() => resetMigrationHarness(db));

test("a database keeps the host port it published on Dokploy", async () => {
  await provisionServer1(db);
  await grantExposePorts(db);
  const runId = await asOwner(() => beginMigration({ url: URL_BASE }));
  await importProject(runId, "dok-prj-blink");
  await settleProvisioning(db);

  const row = await dbRowOf(db, "blink-db");
  assert.equal(row?.exposedPublicly, true);
  assert.equal(row?.exposedPort, 5432);
  assert.ok(row!.connectionStringEnc.length > 0);
});

test("the report tells to update the connection strings only when the host name changed", async () => {
  await provisionServer1(db);
  let runId = await asOwner(() => beginMigration({ url: URL_BASE }));
  await importProject(runId, "dok-prj-blink");
  await settleProvisioning(db);
  assert.match(
    await notesOf(runId),
    /answers as "db-blink-db" and not "blink-db-abc"/,
  );

  await resetMigrationHarness(db);
  await provisionServer1(db);
  Object.assign(source.fixtures["postgres.one"] as object, {
    appName: "db-blink-db",
  });
  runId = await asOwner(() => beginMigration({ url: URL_BASE }));
  await importProject(runId, "dok-prj-blink");
  await settleProvisioning(db);
  const notes = await notesOf(runId);
  assert.match(notes, /It is empty until its data is copied/);
  assert.doesNotMatch(notes, /answers as/);
});

test("a database is renamed whether the app named it by host or by id", async () => {
  await provisionServer1(db);
  const runId = await asOwner(() => beginMigration({ url: URL_BASE }));
  await importProject(runId, "dok-prj-blink");
  await settleProvisioning(db);

  const host = (await dbRowOf(db, "blink-db"))!.host;
  const web = (await db.select().from(appsTable)).find(
    (a) => a.name === "blink-web",
  )!;
  const vars = await db
    .select()
    .from(envVarsTable)
    .where(eq(envVarsTable.appId, web.id));
  const value = (key: string) =>
    decryptSecret(vars.find((v) => v.key === key)!.valueEnc);

  assert.equal(value("DATABASE_URL"), `postgres://blink:pw@${host}:5432/blink`);
  assert.equal(value("QUEUE_DSN"), `postgres://blink:pw@${host}:5432/blink`);
});

test("the review can move that port, or refuse to publish it at all", async () => {
  await provisionServer1(db);
  await grantExposePorts(db);

  const runA = await asOwner(() => beginMigration({ url: URL_BASE }));
  await asOwner(() =>
    importMigrationProject({
      ...CONNECT,
      runId: runA,
      projectId: "dok-prj-blink",
      serviceIds: ["dok-pg-1"],
      placements: [
        { serviceId: "dok-pg-1", serverId: SERVER_1, exposedPort: 25432 },
      ],
    }),
  );
  await settleProvisioning(db);
  const moved = await dbRowOf(db, "blink-db");
  assert.equal(moved?.exposedPort, 25432);
  assert.match(await notesOf(runA), /instead of 5432/);

  await db.execute("truncate table databases cascade;");
  const runB = await asOwner(() => beginMigration({ url: URL_BASE }));
  await asOwner(() =>
    importMigrationProject({
      ...CONNECT,
      runId: runB,
      projectId: "dok-prj-blink",
      serviceIds: ["dok-pg-1"],
      placements: [
        { serviceId: "dok-pg-1", serverId: SERVER_1, exposedPort: null },
      ],
    }),
  );
  await settleProvisioning(db);
  const quiet = await dbRowOf(db, "blink-db");
  assert.equal(quiet?.exposedPublicly, false);
  assert.equal(quiet?.exposedPort, null);
  assert.match(await notesOf(runB), /not published, as chosen/);
});

test("the source holding the port is not a reason to drop it - it is stopped", async () => {
  const { servers: serversTable } =
    await import("../../db/schema/control-plane/servers");
  const { eq } = await import("drizzle-orm");
  await db
    .update(serversTable)
    .set({ ip: "dokploy.acme.test", host: "dokploy.acme.test" })
    .where(eq(serversTable.id, SERVER_1));
  await provisionServer1(db, [5432]);
  await grantExposePorts(db);

  const runId = await asOwner(() => beginMigration({ url: URL_BASE }));
  await importProject(runId, "dok-prj-blink");

  await settleProvisioning(db);
  assert.equal(
    source.calls.filter((p) => p === "postgres.stop").length,
    1,
    "the source was stopped, once",
  );
  const row = await dbRowOf(db, "blink-db");
  assert.equal(row?.exposedPublicly, true, "and the port came over anyway");
  assert.equal(row?.exposedPort, 5432);
});

test("hosting: a team with a ceiling imports its Apps and databases, on the servers Deplo picks", async () => {
  const profile = Symbol.for("deplo.instance-profile");
  const g = globalThis as Record<symbol, unknown>;
  await provisionServer1(db);
  await db
    .update(usersTable)
    .set({ isInstanceAdmin: false })
    .where(eq(usersTable.id, USER_1));
  await writeTeamCeiling(TEAM_A, ALL_CAPABILITIES, { actor: "test" });
  const runId = await asOwner(() => beginMigration({ url: URL_BASE }));
  g[profile] = "hosting";
  try {
    await asOwner(() =>
      importMigrationProject({
        ...CONNECT,
        runId,
        projectId: "dok-prj-blink",
        servers: [{ from: "", to: SERVER_1 }],
        placements: [
          { serviceId: "dok-pg-1", serverId: SERVER_1, exposedPort: null },
        ],
      }),
    );
    await settleProvisioning(db);
  } finally {
    delete g[profile];
  }
  assert.equal((await dbRowOf(db, "blink-db"))?.exposedPublicly, false);
  const names = (await db.select().from(appsTable)).map((a) => a.name);
  assert.ok(names.includes("blink-web"), names.join());
  assert.match(await notesOf(runId), /not published, as chosen/);
  const servers = (await asOwner(() => getMigrationRun(runId)))!.items
    .filter((i) => i.sourceKind === "server")
    .map((i) => i.message ?? "");
  assert.equal(servers.length, 2);
  for (const said of servers) {
    assert.match(said, /servers are chosen for you, so the server picked/);
    assert.doesNotMatch(said, /not one this team can deploy to/);
  }
});

async function sourceOnThisServer() {
  const { servers: serversTable } =
    await import("../../db/schema/control-plane/servers");
  await db
    .update(serversTable)
    .set({ ip: "dokploy.acme.test", host: "dokploy.acme.test" })
    .where(eq(serversTable.id, SERVER_1));
}

test("a live copy never stops the source for its port - it takes a free one", async () => {
  await sourceOnThisServer();
  await provisionServer1(db, [5432]);
  await grantExposePorts(db);

  const runId = await asOwner(() =>
    beginMigration({ url: URL_BASE, liveCopy: true }),
  );
  await importProject(runId, "dok-prj-blink");
  await settleProvisioning(db);

  assert.deepEqual(
    source.calls.filter((p) => p.endsWith(".stop")),
    [],
    "nothing was stopped on the source",
  );
  const row = await dbRowOf(db, "blink-db");
  assert.equal(row?.exposedPublicly, true);
  assert.notEqual(row?.exposedPort, 5432);
  assert.ok(row!.exposedPort! >= 20000 && row!.exposedPort! <= 40000);
  assert.match(
    await notesOf(runId),
    new RegExp(`Published on port ${row!.exposedPort} instead of 5432`),
  );
});

test("a live copy with no free port lands unpublished and says so", async () => {
  await sourceOnThisServer();
  await provisionServer1(db, () => true);
  await grantExposePorts(db);

  const runId = await asOwner(() =>
    beginMigration({ url: URL_BASE, liveCopy: true }),
  );
  await importProject(runId, "dok-prj-blink");
  await settleProvisioning(db);

  assert.deepEqual(
    source.calls.filter((p) => p.endsWith(".stop")),
    [],
  );
  const row = await dbRowOf(db, "blink-db");
  assert.ok(row, "the copy still landed");
  assert.equal(row?.exposedPublicly, false);
  assert.match(
    await notesOf(runId),
    /Port 5432 is taken.*was not published.*Connection settings/,
  );
});

test("without the publish-ports grant the port is dropped, and the report says why", async () => {
  await provisionServer1(db);
  await db.execute(
    `update users set is_instance_admin = false, can_expose_ports = false
       where id = '${USER_1}'`,
  );
  const plan = await asOwner(() => scanMigrationSource(CONNECT));
  const planned = plan.projects
    .flatMap((p) => p.environments.flatMap((e) => e.services))
    .find((s) => s.sourceId === "dok-pg-1")!;
  assert.equal(planned.exposedPort, 5432);

  const runId = await asOwner(() => beginMigration({ url: URL_BASE }));
  await importProject(runId, "dok-prj-blink");
  await settleProvisioning(db);
  const row = await dbRowOf(db, "blink-db");
  assert.equal(row?.exposedPublicly, false);
  assert.match(await notesOf(runId), /permission to publish ports/);
});

test("a name another Environment uses hides nothing, and a second import finds its own", async () => {
  await provisionServer1(db);
  await seedDatabase(db, { id: "db_theirs", name: "blink-db" });
  const status = async () =>
    (
      await asOwner(() => scanMigrationSource(CONNECT))
    ).projects[0].environments[0].services.find((s) => s.kind === "postgres")
      ?.status;
  assert.equal(await status(), "new");

  for (let run = 0; run < 2; run++) {
    const runId = await asOwner(() => beginMigration({ url: URL_BASE }));
    await importProject(runId, "dok-prj-blink");
    await settleProvisioning(db);
    assert.equal(await status(), "exists");
  }
  assert.deepEqual(
    (await db.select().from(databasesTable)).map((d) => d.name).sort(),
    ["blink-db", "blink-db-blink"],
  );
});

test("a name another team's database holds on that server gives this one another name", async () => {
  await provisionServer1(db);
  await seedDatabase(db, {
    id: "db_other_team",
    name: "blink-db",
    teamId: TEAM_B,
  });
  const runId = await asOwner(() => beginMigration({ url: URL_BASE }));
  await importProject(runId, "dok-prj-blink");
  await settleProvisioning(db);

  const mine = (await db.select().from(databasesTable)).find(
    (d) => d.teamId === TEAM_A,
  );
  assert.equal(mine?.name, "blink-db-blink");
  assert.equal(mine?.host, "db-blink-db-blink");
  assert.match(await notesOf(runId), /already taken on this server/);
});

test("an imported database lands in the Environment its apps did", async () => {
  await provisionServer1(db);
  const runId = await asOwner(() => beginMigration({ url: URL_BASE }));
  await importProject(runId, "dok-prj-blink");
  await settleProvisioning(db);

  const row = await dbRowOf(db, "blink-db");
  const app = (await db.select().from(appsTable)).find(
    (a) => a.name === "blink-web",
  );
  assert.ok(app?.environmentId);
  assert.equal(row?.environmentId, app!.environmentId);
});

test("a source stopped for its port starts again when the database cannot be made", async () => {
  await db
    .update(serversTable)
    .set({ ip: "dokploy.acme.test", host: "dokploy.acme.test" })
    .where(eq(serversTable.id, SERVER_1));
  await provisionServer1(db, [5432]);
  await grantExposePorts(db);
  source.fixtures["postgres.start"] = { ok: true };
  await db.execute(
    "alter table databases add constraint test_no_databases check (false) not valid",
  );
  try {
    const runId = await asOwner(() => beginMigration({ url: URL_BASE }));
    await importProject(runId, "dok-prj-blink");
  } finally {
    await db.execute("alter table databases drop constraint test_no_databases");
  }
  assert.ok(source.calls.includes("postgres.stop"));
  assert.ok(source.calls.includes("postgres.start"), source.calls.join(" "));
});

test("an app brought over in a later run names the database an earlier one moved", async () => {
  await provisionServer1(db);
  const importOnly = async (serviceId: string) => {
    const runId = await asOwner(() => beginMigration({ url: URL_BASE }));
    await asOwner(() =>
      importMigrationProject({
        ...CONNECT,
        runId,
        projectId: "dok-prj-blink",
        serviceIds: [serviceId],
      }),
    );
    await settleProvisioning(db);
  };
  await importOnly("dok-pg-1");
  await importOnly("dok-app-web");

  const host = (await dbRowOf(db, "blink-db"))!.host;
  const [url] = await db
    .select()
    .from(envVarsTable)
    .where(eq(envVarsTable.key, "DATABASE_URL"));
  assert.equal(
    decryptSecret(url.valueEnc),
    `postgres://blink:pw@${host}:5432/blink`,
  );
});
