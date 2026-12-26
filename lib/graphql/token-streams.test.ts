import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { seedIdentity, TEAM_A } from "../data/leaf-test-helpers";
import { asUser1 } from "../data/tokens/tokens-test-helpers";
import { createToken } from "../data/tokens/mint";
import { revokeToken } from "../data/tokens/revoke";
import { publishTeamChanged } from "./pubsub";
import { yoga } from "./yoga";
import { recheckTokenStreams } from "./token-streams";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  await seedIdentity(db);
});
after(async () => {
  __resetTestDb();
  await pg.close();
});

test("a subscription ends once the API token it was opened with is revoked", async () => {
  const { raw, token } = await asUser1(() =>
    createToken({ name: "watch", capabilities: ["view"] }),
  );
  const res = await yoga.fetch(
    new Request("http://localhost/api/graphql", {
      method: "POST",
      headers: {
        authorization: `Bearer ${raw}`,
        "content-type": "application/json",
        accept: "text/event-stream",
      },
      body: JSON.stringify({
        query: "subscription { shellPulse { changed } }",
      }),
    }),
  );
  const reader = res.body!.getReader();
  let text = "";
  const until = async (seen: RegExp) => {
    while (!seen.test(text)) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    assert.match(text, seen);
  };
  await until(/"changed":null/);
  await recheckTokenStreams();
  publishTeamChanged(TEAM_A, "backup");
  await until(/"changed":"backup"/);

  await asUser1(() => revokeToken(token.id));
  await recheckTokenStreams();
  publishTeamChanged(TEAM_A, "cron");
  await until(/event: complete|"changed":"cron"/);
  assert.doesNotMatch(text, /"changed":"cron"/);
});
