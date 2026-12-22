import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  extensionInstallations,
  extensionRuns,
} from "../db/schema/control-plane/extensions";
import { listExtensions } from "../data/extension-packages";
import { packDepx } from "./depx-test-helpers";
import { asAdmin, install, seedInstance } from "./host/host-test-helpers";
import { stopHost } from "./host/process";

import { POST } from "@/app/api/extensions/[id]/hooks/[hook]/[secret]/route";

const depx = packDepx(
  {
    slug: "hooked",
    permissions: [],
    webhooks: [{ id: "incoming", label: "Tells the report" }],
  },
  `export const webhooks = { incoming: (r) => { console.log("got " + JSON.stringify(r)); } };`,
);

let db: TestDb;
let pg: PGlite;
let id: string;
let url: string;
let got: string[];
const log = console.log;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  console.log = log;
  stopHost();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  await seedInstance(db);
  id = await install(depx);
  url = (await asAdmin(() => listExtensions()))[0].webhooks[0].url;
  got = [];
  console.log = (...a: unknown[]) => void got.push(a.join(" "));
});

function post(address: string, body = "{}") {
  const full = new URL(address, "https://deplo.test");
  const [, , , inst, , hook, secret] = full.pathname.split("/");
  return POST(
    new NextRequest(full, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        cookie: "session=1",
        "x-signature": "abc",
      },
    }),
    { params: Promise.resolve({ id: inst, hook, secret }) },
  );
}

async function finished() {
  for (let i = 0; i < 100; i++) {
    const runs = await db.select().from(extensionRuns);
    const hook = runs.find((r) => r.trigger === "webhook");
    if (hook?.finishedAt) return hook;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error("the webhook never ran");
}

test("a request to the secret address reaches the worker, without the cookies", async () => {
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
