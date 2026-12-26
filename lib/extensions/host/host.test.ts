import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";

import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  extensionDecisions,
  extensionRuns,
} from "../../db/schema/control-plane/extensions";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import { TEAM_A, TEAM_B, USER_1 } from "../../data/identity-test-helpers";
import { openRun } from "../judge";
import { runWorker } from "../worker-run";
import { stopHost } from "./process";
import { hostCall } from "./sdk-host";
import {
  APP_A,
  APP_B,
  DB_A,
  READS,
  fakeLogsAgent,
  install,
  probeDepx,
  probeWorker,
  seedInstance,
} from "./host-test-helpers";

let db: TestDb;
let pg: PGlite;
let probe: string;
const depx = probeDepx();

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  stopHost();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  await seedInstance(db);
  probe = await install(depx);
});

type Attempt = {
  ok: boolean;
  value?: unknown;
  code?: string;
  message?: string;
};

const fn = (name: string, input: unknown = null, installation = probe) =>
  runWorker(
    installation,
    { group: "functions", name },
    {
      trigger: "cron",
      input,
    },
  );

const click = (name: string, input: unknown = null) =>
  runWorker(
    probe,
    { group: "functions", name },
    {
      trigger: "ui",
      teamId: TEAM_A,
      userId: USER_1,
      input,
    },
  );

const call = async (action: string, input: unknown = {}, as = fn) => {
  const o = await as("call", { action, input });
  assert.ok(o.ok, JSON.stringify(o));
  return o.value as Attempt;
};

const keys = (v: unknown) => Object.keys(v as object).sort();

const SHAPES: Record<string, string[]> = {
  app: [
    "environmentId",
    "folderId",
    "id",
    "name",
    "projectId",
    "slug",
    "status",
    "teamId",
    "updatedAt",
    "url",
  ],
  domain: [
    "appId",
    "createdAt",
    "https",
    "id",
    "name",
    "pathPrefix",
    "primary",
    "redirectTo",
    "status",
    "teamId",
  ],
  env: ["key", "secret", "value"],
  database: [
    "createdAt",
    "engine",
    "environmentId",
    "id",
    "name",
    "status",
    "teamId",
    "version",
  ],
  backup: [
    "createdAt",
    "enabled",
    "id",
    "lastRunAt",
    "lastStatus",
    "name",
    "schedule",
    "target",
    "teamId",
    "timezone",
  ],
  logs: ["container", "lines", "truncated"],
  metrics: [
    "at",
    "containers",
    "cpuPercent",
    "memoryBytes",
    "memoryLimitBytes",
    "memoryPercent",
    "networkInBytes",
    "networkOutBytes",
    "online",
    "running",
  ],
  activity: [
    "actor",
    "appId",
    "createdAt",
    "databaseId",
    "extension",
    "id",
    "message",
    "teamId",
    "type",
  ],
  team: ["createdAt", "id", "name", "slug"],
  member: [
    "joinedAt",
    "name",
    "role",
    "roleName",
    "teamId",
    "userId",
    "username",
  ],
  server: [
    "cpuCores",
    "createdAt",
    "diskGb",
    "id",
    "memoryMb",
    "name",
    "status",
  ],
};

test("on a click, all 13 reads answer in their v1 shape", async () => {
  fakeLogsAgent();
  const o = await click("reads", { appId: APP_A, databaseId: DB_A });
  assert.ok(o.ok, JSON.stringify(o));
  const r = o.value as Record<(typeof READS)[number], Attempt>;
  assert.deepEqual(Object.keys(r).sort(), [...READS].sort());
  for (const action of READS)
    assert.ok(r[action].ok, `${action}: ${JSON.stringify(r[action])}`);
  const v = <T>(a: (typeof READS)[number]) => r[a].value as T;

  const apps = v<{ id: string; status: string }[]>("apps.list");
  assert.deepEqual(
    apps.map((a) => a.id),
    [APP_A],
  );
  assert.deepEqual(keys(apps[0]), SHAPES.app);
  assert.equal(apps[0].status, "running");
  const app = v<{ latestDeployment: unknown }>("apps.read");
  assert.deepEqual(keys(app), [...SHAPES.app, "latestDeployment"].sort());
  assert.equal(app.latestDeployment, null);

  const [domain] = v<{ status: string; name: string }[]>("domains.read");
  assert.deepEqual(keys(domain), SHAPES.domain);
  assert.equal(domain.status, "ready");
  // A secret's value never leaves Deplo: the key, and null.
  assert.deepEqual(
    v<{ key: string }[]>("apps.env.read").sort((a, b) =>
      a.key.localeCompare(b.key),
    ),
    [
      { id: "env_port", key: "PORT", value: "3000", secret: false },
      { id: "env_token", key: "TOKEN", value: null, secret: true },
    ],
  );

  const [database] = v<{ id: string }[]>("databases.list");
  assert.deepEqual(keys(database), SHAPES.database);
  assert.deepEqual(v("databases.read"), database);
  const [backup] = v<{ target: unknown }[]>("backups.read");
  assert.deepEqual(keys(backup), SHAPES.backup);
  assert.deepEqual(backup.target, { kind: "database", id: DB_A });

  assert.deepEqual(keys(v("logs.read")), SHAPES.logs);
  assert.deepEqual(v<{ lines: string[] }>("logs.read").lines, [
    "line one",
    "line two",
  ]);
  assert.deepEqual(keys(v("metrics.read")), SHAPES.metrics);
  const [activity] = v<{ id: string }[]>("activity.read");
  assert.deepEqual(keys(activity), SHAPES.activity);
  assert.equal(activity.id, "act_a");
  assert.deepEqual(
    v<{ id: string }[]>("team.read").map((t) => t.id),
    [TEAM_A],
  );
  assert.deepEqual(keys(v<unknown[]>("members.read")[0]), SHAPES.member);
  assert.deepEqual(keys(v<unknown[]>("servers.read")[0]), SHAPES.server);
});

test("alone, a list reads every team and a resource reads its own", async () => {
  const apps = await call("apps.list");
  assert.deepEqual(
    (apps.value as { id: string; teamId: string }[]).map((a) => [
      a.id,
      a.teamId,
    ]),
    [
      [APP_A, TEAM_A],
      [APP_B, TEAM_B],
    ],
  );
  const one = await call("apps.read", { appId: APP_B });
  assert.equal((one.value as { teamId: string }).teamId, TEAM_B);
  const teams = await call("team.read", { teamId: TEAM_B });
  assert.deepEqual(
    (teams.value as { id: string }[]).map((t) => t.id),
    [TEAM_B],
  );
  // One decision per team the list reached, each in its own team.
  const rows = await db
    .select({ teamId: extensionDecisions.teamId })
    .from(extensionDecisions)
    .where(eq(extensionDecisions.action, "apps.list"));
  assert.deepEqual(rows.map((r) => r.teamId).sort(), [TEAM_A, TEAM_B]);
});

test("alone, apps.env.read lists the variables, a secret's value never", async () => {
  const r = await call("apps.env.read", { appId: APP_A });
  assert.deepEqual(
    (r.value as { key: string; value: string | null }[])
      .map((e) => [e.key, e.value])
      .sort(),
    [
      ["PORT", "3000"],
      ["TOKEN", null],
    ],
  );
});

test("a list pages with limit and offset", async () => {
  const page = async (limit: number, offset: number) =>
    (
      (await call("apps.list", { limit, offset })).value as { id: string }[]
    ).map((a) => a.id);
  assert.deepEqual(await page(1, 0), [APP_A]);
  assert.deepEqual(await page(1, 1), [APP_B]);
  assert.deepEqual(await page(5, 2), []);
});

test("a declared name with no call is UNAVAILABLE, an undeclared one and an unknown name are the same no", async () => {
  const extra = await call("cron", {});
  assert.deepEqual([extra.ok, extra.code], [false, "UNAVAILABLE"]);
  assert.match(extra.message!, /cron is not supported yet/);
  // A fetch reaches the Judge by its URL's host.
  const elsewhere = await call("net.fetch", { url: "https://evil.example/" });
  assert.equal(elsewhere.code, "FORBIDDEN");
  const undeclared = await call("apps.delete", { appId: APP_A });
  const unknown = await call("apps.teleport", { appId: APP_A });
  assert.deepEqual(undeclared, unknown);
  assert.deepEqual(
    [unknown.ok, unknown.code, unknown.message],
    [false, "FORBIDDEN", "FORBIDDEN"],
  );
  const denied = await db
    .select({
      action: extensionDecisions.action,
      reason: extensionDecisions.reason,
    })
    .from(extensionDecisions)
    .where(eq(extensionDecisions.decision, "deny"));
  assert.deepEqual(denied.map((d) => d.action).sort(), [
    "apps.delete",
    "apps.teleport",
    "cron",
    "net.fetch",
  ]);
});

test("an input off the schema is BAD_INPUT, after the permissions", async () => {
  for (const input of [{}, { appId: APP_A, extra: 1 }, { appId: 7 }])
    assert.equal(
      (await call("apps.read", input, click)).code,
      "BAD_INPUT",
      JSON.stringify(input),
    );
  assert.equal((await call("apps.list", { limit: 500 })).code, "BAD_INPUT");
  assert.equal(
    (await call("metrics.read", { appId: APP_A, databaseId: DB_A })).code,
    "BAD_INPUT",
  );
  // The Judge speaks first: an undeclared action is FORBIDDEN whatever its input.
  assert.equal((await call("apps.read", {})).code, "BAD_INPUT");
  assert.equal(
    (await call("apps.delete", { nonsense: true })).code,
    "FORBIDDEN",
  );
  const [row] = await db
    .select({ reason: extensionDecisions.reason })
    .from(extensionDecisions)
    .where(
      and(
        eq(extensionDecisions.action, "apps.read"),
        eq(extensionDecisions.decision, "deny"),
      ),
    );
  assert.equal(row.reason, "the input does not match the schema");
});

test("the 101st call of a run is RATE_LIMITED", async () => {
  const o = await fn("many", { n: 101, action: "team.read" });
  assert.ok(o.ok, JSON.stringify(o));
  const codes = o.value as string[];
  assert.deepEqual(codes.slice(0, 100), Array(100).fill("ok"));
  assert.equal(codes[100], "RATE_LIMITED");
  // A new run starts a new count.
  assert.equal((await call("team.read")).ok, true);
});

test("calls past the limit leave one row, even from a loop that never ends", async () => {
  const refused = async (id: string) =>
    (
      await db
        .select({ reason: extensionDecisions.reason })
        .from(extensionDecisions)
        .innerJoin(
          extensionRuns,
          eq(extensionRuns.id, extensionDecisions.runId),
        )
        .where(
          and(
            eq(extensionRuns.installationId, id),
            eq(extensionDecisions.decision, "deny"),
          ),
        )
    ).map((r) => r.reason);
  const o = await fn("many", { n: 150, action: "team.read" });
  assert.ok(o.ok, JSON.stringify(o));
  assert.deepEqual(
    (o.value as string[]).slice(100),
    Array(50).fill("RATE_LIMITED"),
  );
  assert.deepEqual(await refused(probe), ["over 100 calls in one run"]);

  // Sent together, the first hundred still pass.
  const together = await fn("together", 120);
  assert.ok(together.ok, JSON.stringify(together));
  assert.deepEqual(together.value, [
    ...Array(100).fill("ok"),
    ...Array(20).fill("RATE_LIMITED"),
  ]);

  // Uncaught, it is still a refusal and not the worker's failure.
  const out = await fn("overAndOut");
  assert.deepEqual(
    [out.ok, !out.ok && out.failure, !out.ok && out.code],
    [false, null, "RATE_LIMITED"],
  );

  const flood = await install(
    probeDepx({ slug: "flood", name: "Flood", worker: probeWorker(600) }),
  );
  assert.deepEqual(await fn("flood", null, flood), {
    ok: false,
    failure: "timeout",
    message: "It ran past 600 ms.",
  });
  assert.ok((await refused(flood)).length <= 1);
});

test("the panel itself judges nothing past the first refusal", async () => {
  const run = await openRun({
    installationId: probe,
    trigger: "cron",
    teamId: null,
    mainAction: "tick",
  });
  const ctx = { run, manifest: {} as never, calls: 100, toasts: [] };
  for (let i = 0; i < 3; i++)
    assert.deepEqual(await hostCall(ctx, "team.read", "{}"), {
      ok: false,
      code: "RATE_LIMITED",
      message: "over 100 calls in one run",
      refusal: true,
    });
  const rows = await db
    .select()
    .from(extensionDecisions)
    .where(eq(extensionDecisions.runId, run.id));
  assert.equal(rows.length, 1);
});

test("past 600 calls a minute, an installation is RATE_LIMITED", async () => {
  await pg.query(
    `insert into rate_limits ("key", "count", "reset_at") values ($1, 600, now() + interval '1 minute')`,
    [`extension:${probe}`],
  );
  const r = await call("team.read");
  assert.deepEqual([r.ok, r.code], [false, "RATE_LIMITED"]);
});

test("an infinite loop stops at timeoutMs, sync or after an await", async () => {
  const quick = await install(
    probeDepx({ slug: "quick", name: "Quick", worker: probeWorker(600) }),
  );
  for (const name of ["loop", "asyncLoop", "hang"]) {
    const started = Date.now();
    const o = await fn(name, null, quick);
    const took = Date.now() - started;
    assert.deepEqual(
      o,
      { ok: false, failure: "timeout", message: "It ran past 600 ms." },
      name,
    );
    assert.ok(took >= 600 && took < 2_500, `${name} took ${took} ms`);
  }
  assert.equal((await fn("counter", null, quick)).ok, true);
});

test("past memoryLimitMb a run fails cleanly, and the next one is fine", async () => {
  const o = await fn("hog");
  assert.deepEqual(o, {
    ok: false,
    failure: "memory",
    message: "It went past its 8 MB of memory.",
  });
  const next = await fn("counter");
  assert.deepEqual(next, { ok: true, value: { runs: 1, leak: 1 } });
});

test("a worker's own error keeps its words, whatever they are", async () => {
  for (const message of ["the backup was interrupted", "app out of memory"])
    assert.deepEqual(await fn("says", message), {
      ok: false,
      failure: "exception",
      message: `Error: ${message}`,
    });
});

test("every run gets a fresh VM: nothing leaks from one to the next", async () => {
  for (let i = 0; i < 3; i++)
    assert.deepEqual(await fn("counter"), {
      ok: true,
      value: { runs: 1, leak: 1 },
    });
});

test("the worker sees only __deplo.call and console", async () => {
  const o = await fn("globals");
  assert.deepEqual(o, {
    ok: true,
    value: {
      process: "undefined",
      require: "undefined",
      fetch: "undefined",
      setTimeout: "undefined",
      deplo: ["call"],
      hostCall: "undefined",
    },
  });
});

test("a worker still has no fetch, process or require", async () => {
  const o = await fn("names");
  assert.ok(o.ok, JSON.stringify(o));
  const language: string[] = runInNewContext(
    "Object.getOwnPropertyNames(globalThis)",
  );
  assert.deepEqual(
    (o.value as string[]).filter((n) => !language.includes(n)).sort(),
    [
      "Crypto",
      "CryptoKey",
      "DOMException",
      "InternalError",
      "SubtleCrypto",
      "TextDecoder",
      "TextEncoder",
      "__deplo",
      "atob",
      "btoa",
      "crypto",
      "performance",
      "queueMicrotask",
    ],
  );
});

test("a worker hashes abc to the known SHA-256", async () => {
  assert.deepEqual(await fn("sha256", "abc"), {
    ok: true,
    value: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  });
});

test("a worker signs and verifies an HMAC-SHA256", async () => {
  assert.deepEqual(await fn("hmac", { key: "key", text: "abc" }), {
    ok: true,
    value: {
      signature:
        "9c196e32dc0175f86f4b1cb89289d6619de6bee699e4c378e68309ed97a1a6ab",
      valid: true,
      forged: false,
    },
  });
});

test("getRandomValues differs between two runs", async () => {
  const runs = [await fn("random"), await fn("random")];
  // A restarted host starts from other values too.
  stopHost();
  runs.push(await fn("random"));
  const values = runs.map((o) => (o.ok ? o.value : JSON.stringify(o)));
  for (const v of values) assert.match(String(v), /^[0-9a-f]{64}$/);
  assert.equal(new Set(values).size, 3);
});

test("the memory limit still stops a worker", async () => {
  assert.deepEqual(await fn("hogBytes"), {
    ok: false,
    failure: "memory",
    message: "It went past its 8 MB of memory.",
  });
  const keys = await fn("hogKeys");
  assert.ok(keys.ok, JSON.stringify(keys));
  const mb = (keys.value as number) / 1024 / 1024;
  assert.ok(mb > 8 && mb < 24, `it kept ${mb} MB of keys`);
  assert.equal((await fn("counter")).ok, true);
});

test("a hash that never ends stops, and the run behind it is not lost", async () => {
  const slow = await install(
    probeDepx({ slug: "slow", name: "Slow", worker: probeWorker(600) }),
  );
  const started = Date.now();
  const stuck = fn("slowHash", null, slow);
  const behind = fn("counter");
  assert.deepEqual(await stuck, {
    ok: false,
    failure: "timeout",
    message: "It ran past 600 ms.",
  });
  const took = Date.now() - started;
  assert.ok(took < 8_000, `it took ${took} ms`);
  assert.deepEqual(await behind, { ok: true, value: { runs: 1, leak: 1 } });
});

test("console lines reach the panel's logs, prefixed with the slug", async () => {
  const log = mock.method(console, "log", () => {});
  const error = mock.method(console, "error", () => {});
  try {
    assert.equal((await fn("log")).ok, true);
    const lines = (m: typeof log) =>
      m.mock.calls.map((c) => String(c.arguments[0]));
    assert.ok(
      lines(log).includes('[extension:probe] hello {"from":"the worker"}'),
      lines(log).join("\n"),
    );
    assert.ok(lines(error).includes("[extension:probe] something went wrong"));
  } finally {
    log.mock.restore();
    error.mock.restore();
  }
});

test("schedules and events run their own exports", async () => {
  const tick = await runWorker(
    probe,
    { group: "schedules", name: "tick" },
    { trigger: "cron" },
  );
  assert.deepEqual(tick, { ok: true, value: 2 });
  const event = await runWorker(
    probe,
    { group: "events", name: "deployment.succeeded" },
    { trigger: "event", input: { appId: APP_A } },
  );
  assert.deepEqual(event, { ok: true, value: { received: { appId: APP_A } } });
  const missing = await fn("nope");
  assert.deepEqual(missing, {
    ok: false,
    failure: "exception",
    message: 'The worker exports no functions["nope"].',
  });
});
