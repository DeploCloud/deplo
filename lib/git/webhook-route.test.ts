import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { gitConnections as gitConnectionsTable } from "../db/schema/control-plane/integrations";
import { encryptSecret } from "../crypto";
import { nowIso } from "../ids";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";

import { POST } from "@/app/api/git/webhook/[token]/route";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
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
    tokenEnc: encryptSecret("t"),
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
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

const deliver = (headers: Record<string, string>) =>
  POST(
    new Request("https://deplo.test/api/git/webhook/wht_1", {
      method: "POST",
      headers: { "x-gitlab-event": "Push Hook", ...headers },
      body: "{}",
    }),
    { params: Promise.resolve({ token: "wht_1" }) },
  );

test("a delivery without the connection's secret is refused, a signed one is taken", async () => {
  assert.equal((await deliver({})).status, 401);
  assert.equal((await deliver({ "x-gitlab-token": "nope" })).status, 401);
  assert.equal((await deliver({ "x-gitlab-token": "w" })).status, 200);
});
