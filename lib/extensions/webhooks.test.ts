import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import type { Manifest } from "@deplocloud/sdk/manifest";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  extensionInstallations,
  extensionRuns,
} from "../db/schema/control-plane/extensions";
import { deploMoves } from "../db/schema/control-plane/deplo-move";
import { rateLimits } from "../db/schema/control-plane/instance";
import { invalidateFrozen } from "../data/deplo-move/freeze";
import { listExtensions } from "../data/extensions/packages";
import { activities } from "../db/schema/control-plane/activity";
import { nowIso } from "../ids";
import { FAILURES_TO_PAUSE, workerHealth } from "./breaker";
import { packDepx } from "./depx-test-helpers";
import { asAdmin, install, seedInstance } from "./host/host-test-helpers";
import { installationDir } from "./files";
import { admit, RUNS_WAITING, stopHost } from "./host/process";
import { runWorker } from "./worker-run";

import { POST } from "@/app/api/extensions/[id]/hooks/[hook]/[[...rest]]/route";
import {
  PUBLIC_IP_REQUESTS_PER_MINUTE,
  PUBLIC_IP_WAITING,
  PUBLIC_REFUSALS_PER_MINUTE,
  PUBLIC_REQUESTS_PER_MINUTE,
  REQUESTS_PER_MINUTE,
} from "./webhooks";

const TIMEOUT_MS = 3_000;
// Quotes in the largest answer the SDK lets through: 1 MB as JSON.
const BIG = (1024 * 1024 - '{"status":200,"body":""}'.length) / 2;
const WORKER = {
  entry: "worker/index.mjs",
  runtime: "quickjs",
  timeoutMs: TIMEOUT_MS,
};

// `ask` answers what the body says, or its request; both spin for the body's `spin` first.
const depx = packDepx(
  {
    slug: "hooked",
    permissions: ["cron"],
    schedules: [{ id: "tick", cron: "* * * * *" }],
    webhooks: [
      { id: "incoming", label: "Tells the report" },
      { id: "ask", label: "Answers", sync: true },
    ],
    worker: WORKER,
  },
  `const read = (r) => {
    const b = JSON.parse(r.body || "{}");
    const until = Date.now() + (b.spin ?? 0);
    while (Date.now() < until);
    if (b.fail) throw new Error("boom");
    return b;
  };
  export const schedules = { tick: () => null };
  export const webhooks = {
    incoming: (r) => { read(r); console.log("got " + JSON.stringify(r)); },
    ask: (r) => {
      const { answer, big } = read(r);
      if (big) return { status: 200, body: '"'.repeat(${BIG}) };
      return answer ?? { status: 200, body: JSON.stringify(r) };
    },
  };`,
);

const setProfile = (p?: "standard" | "origin") => {
  (globalThis as Record<symbol, unknown>)[
    Symbol.for("deplo.instance-profile")
  ] = p;
};

let db: TestDb;
let pg: PGlite;
let id: string;
let url: string;
let ask: string;
let got: string[];
const log = console.log;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  console.log = log;
  stopHost();
  setProfile();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  setProfile("standard");
  invalidateFrozen();
  await truncateAll(pg);
  await seedInstance(db);
  id = await install(depx);
  const [shown] = await asAdmin(() => listExtensions());
  url = shown.webhooks[0].url;
  ask = shown.webhooks[1].url;
  got = [];
  console.log = (...a: unknown[]) => void got.push(a.join(" "));
});

function post(
  address: string,
  body: unknown = {},
  headers: Record<string, string> = {},
) {
  const full = new URL(address, "https://deplo.test");
  // As Next hands them over: split first, each part decoded.
  const [, , , inst, , hook, ...rest] = full.pathname
    .split("/")
    .map(decodeURIComponent);
  return POST(
    new NextRequest(full, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        cookie: "session=1",
        "x-signature": "abc",
        ...headers,
      },
    }),
    { params: Promise.resolve({ id: inst, hook, rest }) },
  );
}

async function finished(action = "incoming") {
  for (let i = 0; i < 300; i++) {
    const [run] = await db
      .select()
      .from(extensionRuns)
      .where(
        and(
          eq(extensionRuns.trigger, "webhook"),
          eq(extensionRuns.mainAction, action),
        ),
      );
    if (run?.finishedAt) return run;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("the webhook never ran");
}

// The installation as the image's own: its public webhook is `ask`, at an address with no secret.
async function asProfile(origin: "profile" | "upload" = "profile") {
  setProfile("origin");
  const [row] = await db.select().from(extensionInstallations);
  const m = row.manifest as Manifest;
  await db.update(extensionInstallations).set({
    origin,
    signedBy: "production",
    manifest: {
      ...m,
      profile: "origin",
      webhooks: m.webhooks!.map((w) =>
        w.id === "ask" ? { ...w, public: true } : w,
      ),
    },
  });
}

async function patchHooks(
  change: (
    w: NonNullable<Manifest["webhooks"]>[number],
  ) => NonNullable<Manifest["webhooks"]>[number],
) {
  const [row] = await db.select().from(extensionInstallations);
  const m = row.manifest as Manifest;
  await db
    .update(extensionInstallations)
    .set({ manifest: { ...m, webhooks: m.webhooks!.map(change) } });
}

// Waits for that many webhook runs to be over.
async function ended(count: number) {
  for (let i = 0; i < 300; i++) {
    const runs = (await db.select().from(extensionRuns)).filter(
      (r) => r.trigger === "webhook",
    );
    if (runs.length >= count && runs.every((r) => r.finishedAt)) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("the webhooks never ended");
}

const PUBLIC = "/api/extensions/hooked/hooks/ask";
const from = (ip: string) => ({ "x-forwarded-for": ip });
const webhookRuns = async () =>
  (await db.select().from(extensionRuns)).filter((r) => r.trigger === "webhook")
    .length;

test("a webhook without sync still answers 202 at the same address, and its worker sees no cookie", async () => {
  const res = await post(`${url}?team=a`, '{"n":1}');
  assert.equal(res.status, 202);
  const run = await finished();
  assert.deepEqual([run.mainAction, run.failure], ["incoming", null]);
  const line = got.find((l) => l.includes("got "))!;
  const r = JSON.parse(line.slice(line.indexOf("got ") + 4));
  assert.deepEqual(
    [r.method, r.query, r.body, r.headers["x-signature"], r.headers.cookie],
    ["POST", { team: "a" }, '{"n":1}', "abc", undefined],
  );
});

test("a wrong secret, another webhook, a removed or paused extension: no run", async () => {
  assert.equal((await post(`${url.slice(0, -2)}xx`)).status, 404);
  assert.equal((await post(url.replace("/incoming/", "/other/"))).status, 404);
  assert.equal((await post(url, "x".repeat(256 * 1024 + 1))).status, 413);
  const row = eq(extensionInstallations.id, id);
  await db
    .update(extensionInstallations)
    .set({ pausedUntil: new Date(Date.now() + 60_000).toISOString() })
    .where(row);
  assert.equal((await post(url)).status, 503);
  await db
    .update(extensionInstallations)
    .set({ status: "removed", removedAt: new Date().toISOString() })
    .where(row);
  assert.equal((await post(url)).status, 404);
  const runs = await db.select().from(extensionRuns);
  assert.equal(runs.filter((r) => r.trigger === "webhook").length, 0);
});

test("a wrong secret, a slug on a private webhook and an unknown webhook are the same 404", async () => {
  await asProfile();
  const answers = await Promise.all(
    [
      `${url.slice(0, -2)}xx`,
      `${url}/more`,
      url.replace(/\/[^/]+$/, ""),
      "/api/extensions/hooked/hooks/incoming",
      "/api/extensions/hooked/hooks/other",
      "/api/extensions/nobody/hooks/ask",
    ].map(async (address) => {
      // Even a body over the cap says nothing about which one exists.
      const res = await post(address, "x".repeat(256 * 1024 + 1));
      return `${res.status} ${await res.text()}`;
    }),
  );
  assert.deepEqual(
    [...new Set(answers)],
    ['404 {"error":"Webhook not found"}'],
  );
  assert.equal(await webhookRuns(), 0);
});

test("sync returns the worker's status, headers and body", async () => {
  const res = await post(ask, {
    answer: {
      status: 409,
      headers: { "content-type": "application/json", "x-order": "7" },
      body: '{"n":1}',
    },
  });
  assert.equal(res.status, 409);
  assert.equal(res.headers.get("content-type"), "application/json");
  assert.equal(res.headers.get("x-order"), "7");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(await res.text(), '{"n":1}');

  for (const status of [204, 205, 304]) {
    const empty = await post(ask, {
      answer: { status, headers: { "cache-control": "max-age=60" } },
    });
    assert.deepEqual(
      [empty.status, await empty.text(), empty.headers.get("cache-control")],
      [status, "", "max-age=60"],
    );
  }

  const full = await post(ask, { big: true });
  assert.equal(
    await full.text(),
    '"'.repeat(BIG),
    "1 MB as JSON, escapes included",
  );
});

test("the wait includes the queue, and a run past its wait still finishes", async () => {
  for (let i = 0; i < 2; i++)
    assert.equal((await post(url, { spin: TIMEOUT_MS - 1_000 })).status, 202);
  const since = Date.now();
  const res = await post(ask);
  const waited = Date.now() - since;
  assert.equal(res.status, 504);
  assert.ok(
    waited >= TIMEOUT_MS - 50 && waited < TIMEOUT_MS + 900,
    `${waited}`,
  );
  const run = await finished("ask");
  assert.deepEqual([run.failure, run.error], [null, null]);
});

test("a worker that fails, or an answer Deplo does not send on, is a 502", async () => {
  assert.equal((await post(ask, { fail: true })).status, 502);
  for (const answer of [
    { status: 200, headers: { "set-cookie": "deplo.session_token=x" } },
    { status: 302, headers: { location: "https://elsewhere.example" } },
    { status: 200, headers: { "x-middleware-rewrite": "/" } },
    { status: 200, headers: { "x-a": "1\r\nset-cookie: a=1" } },
    { status: 200, headers: { "x-a": "漢" } },
    { status: 99 },
    "hello",
  ]) {
    const res = await post(ask, { answer });
    assert.equal(res.status, 502, JSON.stringify(answer));
    for (const h of ["set-cookie", "location", "x-middleware-rewrite", "x-a"])
      assert.equal(res.headers.get(h), null);
  }
});

test("an HTML answer is sandboxed and nosniff", async () => {
  const res = await post(ask, {
    answer: {
      status: 200,
      headers: {
        "content-type": "text/html",
        "x-content-type-options": "none",
      },
      body: "<script>fetch('/api/graphql')</script>",
    },
  });
  assert.equal(res.headers.get("content-type"), "text/html");
  assert.equal(
    res.headers.get("content-security-policy"),
    "sandbox; default-src 'none'",
  );
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
});

test("a public webhook gets path, query and the caller's IP, whatever address the caller writes", async () => {
  await asProfile();
  const res = await post(
    `${PUBLIC}/v1/ping?a=b`,
    {},
    {
      ...from("6.6.6.6, 203.0.113.9"),
      "x-real-ip": "6.6.6.6",
      "cf-connecting-ip": "6.6.6.6",
    },
  );
  assert.equal(res.status, 200);
  const got = await res.json();
  assert.deepEqual(
    [got.path, got.query, got.ip, got.headers.cookie],
    ["v1/ping", { a: "b" }, "203.0.113.9", undefined],
  );
  assert.deepEqual(
    await (await post(PUBLIC)).json().then((r) => [r.path, r.ip]),
    ["", null],
  );
  const secret = await (await post(ask)).json();
  assert.deepEqual([secret.path, secret.ip], [undefined, undefined]);
});

test("a public webhook of an uploaded extension is a 404, whatever its row says", async () => {
  await asProfile("upload");
  assert.equal((await post(PUBLIC)).status, 404);
  await asProfile();
  assert.equal((await post(PUBLIC)).status, 200);
  setProfile("standard");
  assert.equal((await post(PUBLIC)).status, 404);
});

test("public takes 1200 a minute, the others 120", async () => {
  await asProfile();
  const spent = (hook: string, count: number) =>
    db
      .insert(rateLimits)
      .values({
        key: `extension-webhook:${id}:${hook}`,
        count,
        resetAt: new Date(Date.now() + 40_000).toISOString(),
      })
      .onConflictDoUpdate({ target: rateLimits.key, set: { count } });
  // The public address and the secret one of the same webhook each have their own count.
  for (const [address, hook, cap] of [
    [PUBLIC, "ask:public", PUBLIC_REQUESTS_PER_MINUTE],
    [ask, "ask", REQUESTS_PER_MINUTE],
    [url, "incoming", REQUESTS_PER_MINUTE],
  ] as const) {
    await spent(hook, cap - 1);
    assert.ok((await post(address)).status < 300, hook);
    const over = await post(address);
    assert.equal(over.status, 429, hook);
    const wait = Number(over.headers.get("retry-after"));
    assert.ok(wait > 0 && wait <= 40, `${wait}`);
  }
  assert.deepEqual(
    [PUBLIC_REQUESTS_PER_MINUTE, REQUESTS_PER_MINUTE],
    [1200, 120],
  );
});

test("twenty 401 answers block that IP, not another, and no worker runs for it", async () => {
  await asProfile();
  const no = { answer: { status: 401 } };
  for (let i = 0; i < PUBLIC_REFUSALS_PER_MINUTE; i++)
    assert.equal((await post(PUBLIC, no, from("203.0.113.9"))).status, 401);
  const runs = await webhookRuns();
  // A forged first hop is still the same caller.
  const blocked = await post(PUBLIC, {}, from("6.6.6.6, 203.0.113.9"));
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("retry-after")) > 0);
  assert.equal(await webhookRuns(), runs);
  const [cap] = await db
    .select()
    .from(rateLimits)
    .where(eq(rateLimits.key, `extension-webhook:${id}:ask:public`));
  assert.equal(cap.count, PUBLIC_REFUSALS_PER_MINUTE, "it spends no request");
  assert.equal((await post(PUBLIC, {}, from("203.0.113.10"))).status, 200);
});

test("401 answers together stop at twenty too, and a webhook that does not answer counts them", async () => {
  await asProfile();
  const no = { answer: { status: 401 } };
  const seen: number[] = [];
  for (let round = 0; round < 4; round++)
    seen.push(
      ...(await Promise.all(
        Array.from({ length: PUBLIC_IP_WAITING }, () =>
          post(PUBLIC, no, from("203.0.113.9")).then((r) => r.status),
        ),
      )),
    );
  assert.equal(
    seen.filter((s) => s === 401).length,
    PUBLIC_REFUSALS_PER_MINUTE,
  );
  assert.equal(await webhookRuns(), PUBLIC_REFUSALS_PER_MINUTE);

  await patchHooks((w) => (w.id === "ask" ? { ...w, sync: false } : w));
  const runs = await webhookRuns();
  for (let i = 0; i < PUBLIC_REFUSALS_PER_MINUTE; i++) {
    assert.equal((await post(PUBLIC, no, from("203.0.113.8"))).status, 202);
    await ended(runs + i + 1);
  }
  assert.equal((await post(PUBLIC, no, from("203.0.113.8"))).status, 429);
});

test("one IP takes 600 a minute whatever the answers, and none of everyone's once over", async () => {
  await asProfile();
  const key = `extension-webhook-ip:${id}:ask:203.0.113.9`;
  await db.insert(rateLimits).values({
    key,
    count: PUBLIC_IP_REQUESTS_PER_MINUTE - 1,
    resetAt: new Date(Date.now() + 40_000).toISOString(),
  });
  const missing = { answer: { status: 404 } };
  const statuses = [];
  for (let i = 0; i < 4; i++)
    statuses.push((await post(PUBLIC, missing, from("203.0.113.9"))).status);
  assert.deepEqual(statuses, [404, 429, 429, 429]);
  assert.equal((await post(PUBLIC, {}, from("203.0.113.10"))).status, 200);
  const [cap] = await db
    .select()
    .from(rateLimits)
    .where(eq(rateLimits.key, `extension-webhook:${id}:ask:public`));
  assert.equal(cap.count, 2);
  assert.equal(PUBLIC_IP_REQUESTS_PER_MINUTE, 600);
});

test("with a hundred webhooks waiting the next is told to come back, and nothing else is refused", async () => {
  const waiting = Array.from({ length: RUNS_WAITING }, () =>
    admit(id, "webhook")!,
  );
  for (const address of [url, ask]) {
    const res = await post(address);
    assert.equal(res.status, 429);
    assert.equal(res.headers.get("retry-after"), "1");
  }
  assert.equal(await webhookRuns(), 0);
  const tick = { group: "schedules", name: "tick" } as const;
  assert.equal((await runWorker(id, tick, { trigger: "cron" })).ok, true);
  waiting.forEach((over) => over());
  assert.equal((await post(ask)).status, 200);
});

test("one IP has ten waiting at most, so another still gets its answer", async () => {
  await asProfile();
  const slow = Array.from({ length: 30 }, () =>
    post(PUBLIC, { spin: 100 }, from("203.0.113.9")),
  );
  const other = await post(PUBLIC, {}, from("203.0.113.10"));
  assert.equal(other.status, 200);
  const answers = await Promise.all(slow);
  const limited = answers.filter((r) => r.status === 429);
  assert.equal(limited.length, 30 - PUBLIC_IP_WAITING);
  assert.ok(Number(limited[0].headers.get("retry-after")) > 0);
  assert.deepEqual((await limited[0].json()).error, {
    code: "rate_limited",
    message: "Too many requests",
    owner: "billing",
  });
  assert.equal(PUBLIC_IP_WAITING, 10);
  // Once they are done, it may ask again.
  assert.equal((await post(PUBLIC, {}, from("203.0.113.9"))).status, 200);
});

test("a stranger's requests never pause the extension, its own runs still do", async () => {
  await asProfile();
  const paused = async () =>
    (await db.select().from(extensionInstallations))[0].pausedUntil !== null;
  for (let i = 0; i < FAILURES_TO_PAUSE + 2; i++)
    assert.equal((await post(PUBLIC, { fail: true })).status, 502);
  assert.equal(await paused(), false);
  const shown = (await db.select().from(activities)).filter(
    (a) => a.messageKey === "instance.extensionFailed",
  );
  assert.equal(shown.length, 1, "nor fill the Activity");
  for (let i = 0; i < FAILURES_TO_PAUSE; i++) {
    assert.equal(await paused(), false, `after ${i} of its own`);
    await runWorker(
      id,
      { group: "webhooks", name: "incoming" },
      { trigger: "webhook", input: { body: '{"fail":true}' } },
    );
  }
  assert.equal(await paused(), true);
  // Back from the pause, one more of a stranger's is still not one of its own.
  await db
    .update(extensionInstallations)
    .set({ pausedUntil: new Date(Date.now() - 1_000).toISOString() });
  assert.equal((await post(PUBLIC, { fail: true })).status, 502);
  assert.equal((await post(PUBLIC)).status, 200);
});

test("a stranger's failure leaves the card and the slots alone, one of its own does not", async () => {
  await asProfile();
  const card = async () =>
    (await workerHealth(await db.select().from(extensionInstallations))).get(
      id,
    )!;
  assert.equal((await post(PUBLIC, { fail: true })).status, 502);
  assert.deepEqual(
    [(await card()).state, (await card()).lastError],
    ["running", null],
  );
  await runWorker(
    id,
    { group: "webhooks", name: "incoming" },
    { trigger: "webhook", input: { body: '{"fail":true}' } },
  );
  // Nor does a stranger's success hide it.
  assert.equal((await post(PUBLIC)).status, 200);
  assert.equal((await card()).state, "error");
  assert.match((await card()).lastError!, /boom/);
});

test("a request queued when the pause comes is told when to come back", async () => {
  const fails = (spin = 0) =>
    runWorker(
      id,
      { group: "webhooks", name: "incoming" },
      {
        trigger: "webhook",
        input: { body: JSON.stringify({ fail: true, spin }) },
      },
    );
  for (let i = 1; i < FAILURES_TO_PAUSE; i++) await fails();
  const last = fails(600);
  await new Promise((r) => setTimeout(r, 200));
  const res = await post(ask);
  await last;
  assert.equal(res.status, 503);
  assert.ok(Number(res.headers.get("retry-after")) > 0);
});

test("a worker that cannot start is still paused by its own runs", async () => {
  await asProfile();
  writeFileSync(
    join(installationDir(id), "worker/index.mjs"),
    "throw new Error('broken');",
  );
  for (let i = 0; i < FAILURES_TO_PAUSE; i++) {
    assert.equal((await post(PUBLIC)).status, 502);
    await runWorker(
      id,
      { group: "schedules", name: "tick" },
      { trigger: "cron" },
    );
  }
  assert.equal((await post(PUBLIC)).status, 503);
});

test("on a public webhook a body over the cap is the caller's, and a slash inside a part is no path", async () => {
  await asProfile();
  const big = "x".repeat(256 * 1024 + 1);
  const res = await post(PUBLIC, big);
  const { error } = await res.json();
  assert.equal(res.status, 413);
  assert.deepEqual([error.code, error.owner], ["invalid_request", "billing"]);
  assert.match(error.message, /too large/);
  assert.equal(typeof (await (await post(ask, big)).json()).error, "string");

  assert.equal((await post(`${PUBLIC}/v1/a%2Fb`)).status, 404);
  assert.equal(await webhookRuns(), 0);
  assert.equal(
    (await (await post(`${PUBLIC}/v1/a%20b`)).json()).path,
    "v1/a b",
  );
});

test("a frozen Deplo answers no webhook, a paused extension says when to retry", async () => {
  await asProfile();
  await db.insert(deploMoves).values({
    id: "dmv_1",
    side: "target",
    state: "copying",
    startedBy: "user_1",
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  invalidateFrozen();
  try {
    for (const address of [url, ask, PUBLIC])
      assert.equal((await post(address)).status, 503);
    assert.equal(await webhookRuns(), 0);
  } finally {
    await db.delete(deploMoves);
    invalidateFrozen();
  }
  await db
    .update(extensionInstallations)
    .set({ pausedUntil: new Date(Date.now() + 30_000).toISOString() });
  const res = await post(PUBLIC);
  assert.equal(res.status, 503);
  assert.ok(Number(res.headers.get("retry-after")) > 20);
});

test("an instance admin reads which address is public and which one answers", async () => {
  await asProfile();
  // A Deplo with Origin asks its admin for a second factor first.
  setProfile("standard");
  const [e] = await asAdmin(() => listExtensions());
  assert.deepEqual(
    e.webhooks.map((w) => [w.id, w.sync, w.public]),
    [
      ["incoming", false, false],
      ["ask", true, true],
    ],
  );
  assert.ok(e.webhooks[1].url.endsWith(PUBLIC));
});

test("on a public webhook Deplo's own errors say whose they are, a private one keeps its words", async () => {
  await asProfile();
  const told = async (address: string, body: unknown = {}) => {
    const res = await post(address, body);
    return [res.status, (await res.json()).error];
  };
  const down = (message: string) => ({
    code: "unavailable",
    message,
    owner: "deplo",
  });
  const failed = "The extension did not answer";
  const late = "The extension took too long to answer";
  const paused = "The extension is paused: try again later";
  const busy = "Too many requests";
  assert.deepEqual(await told(PUBLIC, { fail: true }), [502, down(failed)]);
  assert.deepEqual(await told(ask, { fail: true }), [502, failed]);
  for (const [address, error] of [
    [PUBLIC, down(late)],
    [ask, late],
  ] as const) {
    assert.equal((await post(url, { spin: TIMEOUT_MS - 500 })).status, 202);
    assert.deepEqual(await told(address, { spin: 1_000 }), [504, error]);
  }

  const resetAt = new Date(Date.now() + 40_000).toISOString();
  const count = PUBLIC_REQUESTS_PER_MINUTE;
  for (const address of ["ask", "ask:public"]) {
    const key = `extension-webhook:${id}:${address}`;
    await db
      .insert(rateLimits)
      .values({ key, count, resetAt })
      .onConflictDoUpdate({ target: rateLimits.key, set: { count, resetAt } });
  }
  const limited = await post(PUBLIC);
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
  assert.deepEqual(
    [limited.status, await limited.json()],
    [429, { error: { code: "rate_limited", message: busy, owner: "billing" } }],
  );
  assert.deepEqual(await told(ask), [429, busy]);

  await db
    .update(extensionInstallations)
    .set({ pausedUntil: new Date(Date.now() + 30_000).toISOString() });
  assert.deepEqual(await told(PUBLIC), [503, down(paused)]);
  assert.deepEqual(await told(ask), [503, paused]);

  await db.insert(deploMoves).values({
    id: "dmv_1",
    side: "target",
    state: "copying",
    startedBy: "user_1",
    createdAt: nowIso(),
    updatedAt: nowIso(),
  });
  invalidateFrozen();
  try {
    const [status, words] = await told(ask);
    assert.equal(status, 503);
    assert.equal(typeof words, "string");
    const frozen = await post(PUBLIC);
    assert.equal(frozen.headers.get("retry-after"), "60");
    assert.deepEqual(
      [frozen.status, (await frozen.json()).error],
      [503, down(words)],
    );
  } finally {
    await db.delete(deploMoves);
    invalidateFrozen();
  }
});

test("an error the worker answers reaches the caller as it wrote it", async () => {
  await asProfile();
  const body = '{"error":{"code":"x","message":"y","owner":"provider"}}';
  const res = await post(PUBLIC, { answer: { status: 503, body } });
  assert.deepEqual([res.status, await res.text()], [503, body]);
});
