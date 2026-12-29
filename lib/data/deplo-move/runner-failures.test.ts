import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-move-"));

import { __resetTestDb, __setTestDb } from "../../db/client";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { activities } from "../../db/schema/control-plane/activity";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { __setMigrationFetchForTest } from "../../migration/transport";
import { instanceFrozen, invalidateFrozen } from "./freeze";
import {
  COPY_FAILED,
  SKIPPED_NOTE,
  WORKLOAD_FAILED,
  __setRestorerForTest,
  __waitForMoveForTest,
} from "./runner";
import {
  agents,
  asCopiedAdmin,
  deploys,
  failsAtFirst,
  old,
  oldDeploGone,
  resetRunnerFixture,
  setDeployStatus,
  startedMove,
  undoRunnerFixture,
} from "./runner-test-helpers";
import {
  SKIPPED_BY_HAND,
  cancelMove,
  finishMoveWithoutSource,
  retryMove,
  skipMoveWorkload,
} from "./target";
import { moveStatus } from "./target-status";
import { NEW, OLD, SELF_IP, dumpOf, stepsCalled } from "./target-test-helpers";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  process.env.DEPLO_PUBLIC_URL = NEW;
  process.env.DEPLO_SERVER_IP = SELF_IP;
});

after(async () => {
  undoRunnerFixture();
  __resetTestDb();
  await pg.close();
  rmSync(process.env.DEPLO_DATA_DIR!, { recursive: true, force: true });
});

beforeEach(() => resetRunnerFixture(db, pg));

async function quietly<T>(fn: () => Promise<T>): Promise<[T, string]> {
  const said: string[] = [];
  const saved = { error: console.error, warn: console.warn, log: console.log };
  for (const k of ["error", "warn", "log"] as const)
    console[k] = (...args: unknown[]) =>
      said.push(
        args
          .map((a) => (typeof a === "string" ? a : inspect(a, { depth: 8 })))
          .join(" "),
      );
  try {
    return [await fn(), said.join("\n")];
  } finally {
    Object.assign(console, saved);
  }
}

test("a workload that fails is recorded, the rest still go, and a retry finishes it", async () => {
  old.fail.volume = {
    status: 424,
    error: "web: The server agent did not answer.",
    id: "db_main",
    times: 1,
  };
  const id = await startedMove();

  let status = await moveStatus(id);
  assert.equal(status?.state, "failed");
  assert.equal(
    status?.error,
    "1 app or database could not be copied: see why below, then try again.",
  );
  assert.deepEqual(
    status?.workloads.map((w) => [w.id, w.state, w.error]),
    [
      ["db_main", "failed", "web: The server agent did not answer."],
      ["prj_site", "done", ""],
      ["prj_web", "done", ""],
    ],
  );
  assert.deepEqual(
    status?.steps.map((s) => s.state),
    ["done", "failed", "waiting"],
  );
  assert.equal(status?.canRetry, true, "a retry stays public");
  assert.equal(status?.canCancel, false, "the copy landed: admins only");
  assert.equal(status?.canFinishWithoutSource, false);
  assert.equal(status?.canSkip, false);
  assert.equal(status?.needsAdminSignIn, true);
  const asAdminSees = await asCopiedAdmin(() => moveStatus(id));
  assert.equal(asAdminSees?.canCancel, true);
  assert.equal(asAdminSees?.canFinishWithoutSource, true);
  assert.equal(asAdminSees?.canSkip, true);
  assert.equal(asAdminSees?.needsAdminSignIn, false);
  assert.deepEqual([...old.paused], [], "the failed one was resumed there");
  assert.equal(stepsCalled(old).includes("finish"), false);
  invalidateFrozen();
  assert.equal(await instanceFrozen(), null, "only the copy freezes");

  const before = old.calls.length;
  await retryMove(id);
  await __waitForMoveForTest();
  status = await moveStatus(id);
  assert.equal(status?.state, "done", status?.error ?? "");
  assert.deepEqual(stepsCalled(old).slice(before), [
    "workload:db_main",
    "pause:db_main",
    "volume:db_main",
    "volume:db_main",
    "resume:db_main",
    "finish",
  ]);
  assert.equal(deploys.length, 2, "nothing done is deployed again");
});

test("a workload whose lease lapsed mid-copy is failed, never taken as copied", async () => {
  old.lapsed.add("prj_web");
  const id = await startedMove();
  const status = await moveStatus(id);
  assert.equal(status?.state, "failed");
  assert.deepEqual(
    status?.workloads.map((w) => [w.id, w.state, w.error]),
    [
      ["db_main", "done", ""],
      ["prj_site", "done", ""],
      [
        "prj_web",
        "failed",
        "The old Deplo started it again before its data finished copying. Try again.",
      ],
    ],
  );
  assert.equal(
    agents.calls.includes("start:srv_self:web"),
    false,
    "a torn copy is not started here",
  );
});

test("a deploy that fails here fails only its own workload", async () => {
  setDeployStatus("error");
  const id = await startedMove();
  const status = await moveStatus(id);
  assert.equal(status?.state, "failed");
  assert.deepEqual(
    status?.workloads.map((w) => [w.id, w.state, w.error]),
    [
      ["db_main", "done", ""],
      [
        "prj_site",
        "failed",
        "site did not deploy here: open its deployments to see why.",
      ],
      [
        "prj_web",
        "failed",
        "web did not deploy here: open its deployments to see why.",
      ],
    ],
  );
  assert.deepEqual([...old.paused], [], "the old one runs on");
});

test("an app that cannot start before its data is here is deployed again once it is", async () => {
  failsAtFirst.add("prj_web");
  const status = await moveStatus(await startedMove());
  assert.equal(status?.state, "done", status?.error ?? "");
  assert.deepEqual(
    deploys.map((d) => d.appId),
    ["prj_site", "prj_web", "prj_web"],
  );
  assert.ok(stepsCalled(old).includes("files:prj_web"));
  assert.equal(
    agents.calls.includes("start:srv_self:web"),
    false,
    "the second deploy starts it",
  );
});

test("an app whose build fails here never stops the old one", async () => {
  setDeployStatus("error");
  agents.failing.set("stop:srv_self:web", "no such stack");
  const status = await moveStatus(await startedMove());
  const web = status?.workloads.find((w) => w.id === "prj_web");
  assert.match(web?.error ?? "", /did not deploy here/);
  assert.equal(stepsCalled(old).includes("pause:prj_web"), false);
});

test("with the old Deplo gone, the move finishes without what never came across", async () => {
  old.fail.workload = { status: 409, error: "Not now.", id: "prj_web" };
  const id = await startedMove();
  const before = await asCopiedAdmin(() => moveStatus(id));
  assert.equal(before?.state, "failed");
  assert.equal(before?.canFinishWithoutSource, true);

  await assert.rejects(
    () => asCopiedAdmin(() => finishMoveWithoutSource(id)),
    /The old Deplo answers again: try again instead\./,
  );
  oldDeploGone();
  await assert.rejects(() => finishMoveWithoutSource(id), /Unauthorized/);
  const status = await asCopiedAdmin(() => finishMoveWithoutSource(id));
  assert.equal(status.state, "done");
  assert.equal(
    status.error,
    "Finished without the old Deplo: 1 app or database was left out.",
  );
  assert.deepEqual(
    status.workloads.map((w) => [w.id, w.state, w.error]),
    [
      ["db_main", "done", ""],
      ["prj_site", "done", ""],
      ["prj_web", "skipped", SKIPPED_NOTE],
    ],
  );
  assert.deepEqual(
    status.steps.map((s) => s.state),
    ["done", "failed", "done"],
  );
  assert.deepEqual(
    deploys.map((d) => d.appId),
    ["prj_site"],
    "web is left out, never deployed empty",
  );
  assert.ok(status.finishedAt);
  assert.equal(status.canFinishWithoutSource, false);
  assert.equal(status.canCancel, false);
  const notes = await db.select().from(activities);
  assert.ok(
    notes.some((a) =>
      /without the old one at https:\/\/old\.deplo\.test: 1 app or database was left out$/.test(
        a.message,
      ),
    ),
  );
  await assert.rejects(
    () => asCopiedAdmin(() => finishMoveWithoutSource(id)),
    /already finished/,
  );
  await assert.rejects(() => cancelMove(id), /can no longer be cancelled/);
});

test("a cut-off copy fails the copy step, changes nothing, and a retry copies again", async () => {
  old.dump = dumpOf({}).slice(0, -1);
  const id = await startedMove();

  let status = await moveStatus(id);
  assert.equal(status?.state, "failed");
  assert.match(status?.error ?? "", /cut off/);
  assert.deepEqual(
    status?.steps.map((s) => s.state),
    ["failed", "waiting", "waiting"],
  );
  assert.equal(status?.canFinishWithoutSource, false);

  old.dump = dumpOf({});
  await retryMove(id);
  await __waitForMoveForTest();
  status = await moveStatus(id);
  assert.equal(status?.state, "done", status?.error ?? "");
  assert.equal(stepsCalled(old).filter((s) => s === "dump").length, 2);
});

test("a database error during the copy never reaches the status or the log", async () => {
  const secret = "scrypt$16384$8$1$c2VjcmV0$leaked-hash";
  __setRestorerForTest(async () => {
    throw Object.assign(
      new Error(
        `Failed query: insert into "users" select * from json_populate_recordset(null::"users", $1::json)\nparams: [{"email":"ada@old.test","password":"${secret}"}]`,
      ),
      {
        query: 'insert into "users" select * from json_populate_recordset(...)',
        params: [`[{"email":"ada@old.test","password":"${secret}"}]`],
        cause: Object.assign(new Error(`duplicate key value: ${secret}`), {
          code: "23505",
          table: "users",
          constraint: "users_email_key",
          detail: `Key (password)=(${secret}) already exists.`,
        }),
      },
    );
  });
  const [id, said] = await quietly(() => startedMove());

  const status = await moveStatus(id);
  assert.equal(status?.state, "failed");
  assert.equal(status?.error, COPY_FAILED);
  assert.ok(!said.includes(secret), said);
  assert.ok(!said.includes("ada@old.test"), said);
  assert.match(said, /code 23505, table users, constraint users_email_key/);
});

test("a database error while copying a workload is named, never quoted", async () => {
  const secret = "postgres://app:hunter2@db-main/main";
  await pg.exec(`
    create function deny_running() returns trigger language plpgsql as $$
    begin
      if new.status = 'running' then
        raise exception 'refused %', '${secret}';
      end if;
      return new;
    end $$;
    create trigger deny_running before update on databases
      for each row execute function deny_running();`);
  try {
    const [id, said] = await quietly(() => startedMove());
    const status = await moveStatus(id);
    assert.equal(status?.state, "failed");
    assert.equal(
      status?.workloads.find((w) => w.id === "db_main")?.error,
      WORKLOAD_FAILED,
    );
    assert.ok(!said.includes(secret), said);
    assert.match(said, /a database error \(code P0001/);
  } finally {
    await pg.exec(`drop trigger deny_running on databases;
      drop function deny_running();`);
  }
});

test("an admin skips a workload that keeps failing, and the move finishes without it", async () => {
  old.fail.workload = { status: 409, error: "Not now.", id: "prj_web" };
  const id = await startedMove();
  assert.equal((await moveStatus(id))?.state, "failed");

  await assert.rejects(
    () => skipMoveWorkload(id, "app", "prj_web"),
    /Unauthorized/,
  );
  await assert.rejects(
    () => asCopiedAdmin(() => skipMoveWorkload(id, "app", "prj_site")),
    /Only an app or database that failed can be left out/,
  );
  agents.calls.length = 0;
  const skipped = await asCopiedAdmin(() =>
    skipMoveWorkload(id, "app", "prj_web"),
  );
  assert.equal(
    skipped.workloads.find((w) => w.id === "prj_web")?.state,
    "skipped",
  );
  await __waitForMoveForTest();

  const status = await moveStatus(id);
  assert.equal(status?.state, "done", status?.error ?? "");
  assert.deepEqual(
    status?.workloads.map((w) => [w.id, w.state, w.error]),
    [
      ["db_main", "done", ""],
      ["prj_site", "done", ""],
      ["prj_web", "skipped", SKIPPED_BY_HAND],
    ],
  );
  assert.equal(stepsCalled(old).at(-1), "finish");
  assert.deepEqual(agents.calls, ["stop:srv_self:web"]);
  const [web] = await db
    .select()
    .from(appsTable)
    .where(eq(appsTable.id, "prj_web"));
  assert.equal(web.status, "idle");
  const notes = await db.select().from(activities);
  assert.ok(
    notes.some(
      (a) =>
        a.teamId === "team_src1" &&
        a.actor === "user_src" &&
        a.message === `Left web out of the copy from ${OLD}`,
    ),
  );
});

test("a refused resume fails the workload; one that never arrived leaves it to the lease", async () => {
  old.fail.resume = {
    status: 409,
    error: "This move was cancelled on the old Deplo.",
    id: "db_main",
  };
  __setMigrationFetchForTest(async (input, init) => {
    if (input.endsWith("/resume") && String(init?.body).includes("prj_web"))
      throw Object.assign(new TypeError("fetch failed"), {
        cause: { code: "ECONNRESET" },
      });
    return old.fetch(input, init);
  });
  const [id] = await quietly(() => startedMove());

  assert.deepEqual(
    (await moveStatus(id))?.workloads.map((w) => [w.id, w.state, w.error]),
    [
      ["db_main", "failed", "This move was cancelled on the old Deplo."],
      ["prj_site", "done", ""],
      ["prj_web", "done", ""],
    ],
  );
  assert.equal(agents.calls.includes("start:srv_self:db-main"), false);
});

test("a volume gone from the old server fails its workload by name; folders the old server keeps are noted", async () => {
  delete old.data["volume:deplo-web_data"];
  old.workloads.prj_site = {
    ...old.workloads.prj_site,
    skippedHostPaths: ["/etc/ssl", "/var/run/docker.sock"],
  };
  const id = await startedMove();

  assert.deepEqual(
    (await moveStatus(id))?.workloads.map((w) => [w.id, w.state, w.error]),
    [
      ["db_main", "done", ""],
      [
        "prj_site",
        "done",
        "Not copied, as they are the old server's own folders: /etc/ssl, /var/run/docker.sock.",
      ],
      [
        "prj_web",
        "failed",
        "The volume deplo-web_data is not on the old server, so it could not be copied.",
      ],
    ],
  );
  assert.deepEqual([...old.paused], []);
  assert.equal(agents.calls.includes("start:srv_self:web"), false);
});
