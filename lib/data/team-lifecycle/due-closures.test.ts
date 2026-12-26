import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps } from "../../db/schema/control-plane/apps";
import { teams } from "../../db/schema/control-plane/identity";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { seedApp, seedServer, SERVER_1 } from "../app-graph-test-helpers";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { runDueAppClosures } from "./app-suspension";
import { runDueTeamClosures } from "./closure";

const due = {
  suspendedAt: "2026-01-01T00:00:00.000Z",
  closingSince: "2026-01-01T00:00:00.000Z",
  terminateAfter: "2026-01-02T00:00:00.000Z",
};

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({ capabilities: [] }),
        destroyStack: async () => ({ ok: true, error: "" }),
        close() {},
      }) as unknown as AgentConnection,
  );
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db, SERVER_1, { provisioned: true });
  await pg.exec(`
    create function refuse_delete() returns trigger as $$ begin
      if old.id in ('prj_stuck', '${TEAM_A}') then raise 'refused'; end if;
      return old;
    end $$ language plpgsql;
    create trigger refuse_delete before delete on apps for each row execute function refuse_delete();
    create trigger refuse_delete before delete on teams for each row execute function refuse_delete();`);
});
after(async () => {
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

test("an App whose deletion fails does not hold back the others", async () => {
  await seedApp(db, { id: "prj_stuck", slug: "stuck" });
  await seedApp(db, { id: "prj_next", slug: "next" });
  await db.update(apps).set(due);
  assert.equal(await runDueAppClosures(), 1);
  assert.deepEqual(await db.select({ id: apps.id }).from(apps), [
    { id: "prj_stuck" },
  ]);
});

test("a team whose deletion fails does not hold back the others", async () => {
  await db.update(teams).set(due);
  assert.equal(await runDueTeamClosures(), 1);
  const left = (await db.select({ id: teams.id }).from(teams)).map((t) => t.id);
  assert.ok(left.includes(TEAM_A) && !left.includes(TEAM_B), left.join());
});
