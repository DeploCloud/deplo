import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { gitConnections as gitConnectionsTable } from "../db/schema/control-plane/integrations";
import { encryptSecret } from "../crypto";
import { nowIso } from "../ids";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { runMaintenanceSweep } from "./maintenance";

let db: TestDb;
let pg: PGlite;
const realFetch = globalThis.fetch;
const dialed: string[] = [];
let answer = 503;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  globalThis.fetch = (async (input: string | URL | Request) => {
    dialed.push(String(input instanceof Request ? input.url : input));
    return new Response("{}", { status: answer });
  }) as typeof fetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  __resetTestDb();
  await pg.close();
});

test("a git token that no longer opens marks the connection failing, without dialing it empty", async () => {
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await db.insert(gitConnectionsTable).values({
    id: "gitc_1",
    teamId: TEAM_A,
    provider: "gitlab",
    label: "Acme GitLab",
    baseUrl: "https://gitlab.acme.test",
    username: "oauth2",
    tokenEnc: "v1.AAAA.AAAA.AAAA",
    webhookSecretEnc: encryptSecret("w"),
    webhookToken: "wht_1",
    accountLogin: "acme",
    avatarUrl: "",
    health: "ok",
    healthError: "",
    tokenExpiresAt: null,
    createdAt: nowIso(),
    createdBy: USER_1,
  });

  await runMaintenanceSweep();

  const [row] = await db.select().from(gitConnectionsTable);
  assert.equal(row.health, "failing");
  assert.match(row.healthError, /token could not be decrypted/);
  assert.ok(!dialed.some((u) => u.includes("gitlab.acme.test")));
});

test("a git host an admin allowed on a private address is asked there, not refused", async () => {
  await db.delete(gitConnectionsTable);
  await db.insert(gitConnectionsTable).values({
    id: "gitc_2",
    teamId: TEAM_A,
    provider: "gitlab",
    label: "Office GitLab",
    baseUrl: "http://10.0.0.9",
    allowPrivateEndpoint: true,
    username: "oauth2",
    tokenEnc: encryptSecret("glpat-x"),
    webhookSecretEnc: encryptSecret("w"),
    webhookToken: "wht_2",
    accountLogin: "acme",
    avatarUrl: "",
    health: "ok",
    healthError: "",
    tokenExpiresAt: null,
    createdAt: nowIso(),
    createdBy: USER_1,
  });
  await runMaintenanceSweep();
  assert.ok(dialed.some((u) => u.startsWith("http://10.0.0.9")));
});

test("a git host that is down does not fail the connection, a refused token does", async () => {
  const health = async () => {
    await runMaintenanceSweep();
    const [row] = await db.select().from(gitConnectionsTable);
    return row.health;
  };
  assert.equal(await health(), "ok");
  answer = 401;
  assert.equal(await health(), "failing");
  answer = 503;
  assert.equal(await health(), "failing", "still the last thing it said");
});
