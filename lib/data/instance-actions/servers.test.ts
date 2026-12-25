import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import {
  serverAgentCapabilities,
  servers,
} from "../../db/schema/control-plane/servers";
import { USERNS_REMAP_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { seedServer } from "../app-graph-test-helpers";
import { assertUsersApart } from "../hosting/userns";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { assertOnlyItsBadge, runner } from "./gate-test-helpers";
import { seedProfile } from "./instance-test-helpers";
import { serverActions } from "./servers";

const run = runner(serverActions);
let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});
after(async () => {
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  await truncateAll(pg);
  await seedProfile("hosting");
  await seedIdentity(db);
  for (const id of ["srv_apart", "srv_shared", "srv_new", "srv_backups"])
    await seedServer(db, id, { provisioned: true });
  const set = (id: string, patch: Partial<typeof servers.$inferInsert>) =>
    db.update(servers).set(patch).where(eq(servers.id, id));
  await set("srv_apart", { cpuCores: 4, memoryMb: 8192, diskGb: 100 });
  await set("srv_shared", { status: "offline" });
  await set("srv_new", { status: "warning" });
  await set("srv_backups", { storageOnly: true });
  await db.insert(serverAgentCapabilities).values(
    [
      { serverId: "srv_apart", capability: USERNS_REMAP_CAPABILITY },
      { serverId: "srv_shared", capability: "backup" },
    ].map((c) => ({
      ...c,
      agentVersion: "9.9.9",
      reportedAt: "2026-12-01T00:00:00.000Z",
    })),
  );
});

test("every server action refuses whoever is not on its own badge", () =>
  assertOnlyItsBadge(serverActions, { admin: USER_1, teamId: TEAM_A }));

test("servers.capacity says room, separate user ids and who is online, only where Apps run", async () => {
  const by = Object.fromEntries(
    (await run("servers.capacity", {})).map((s) => [s.serverId, s]),
  );
  assert.deepEqual(Object.keys(by).sort(), [
    "srv_apart",
    "srv_new",
    "srv_shared",
  ]);
  assert.ok(by.srv_apart!.room!.memoryMb > 0);
  assert.deepEqual(
    ["srv_apart", "srv_shared", "srv_new"].map((id) => [
      by[id]!.sharedUserIds,
      by[id]!.accepted,
      by[id]!.online,
    ]),
    [
      [false, false, true],
      [true, false, false],
      [null, false, true],
    ],
  );
});

test("servers.accept lets the refused server take a deploy, and says who did", async () => {
  const deploy = () => assertUsersApart("srv_shared", ["backup"]);
  await assert.rejects(deploy(), { key: "servers.hosting.sharedUserIds" });
  assert.equal(
    await run(
      "servers.accept",
      { serverId: "srv_shared", accepted: true },
      { id: USER_1, name: "Anna" },
    ),
    null,
  );
  await deploy();
  const [entry] = await db.select().from(activities);
  assert.deepEqual(
    [entry!.messageKey, entry!.actor],
    ["instance.sharedUserIdsAccepted", "Anna"],
  );
  await assert.rejects(
    run("servers.accept", { serverId: "srv_nobody", accepted: true }),
    { key: "apps.server.notFound" },
  );
});
