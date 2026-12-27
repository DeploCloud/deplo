import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { randomBytes } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "./db/test-harness";
import { __setTestDb, __resetTestDb } from "./db/client";
import {
  clearLoginLimits,
  loginAccountLimits,
  rateLimit,
  refundRateLimit,
  sweepRateLimits,
} from "./security";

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
  await pg.exec("delete from rate_limits");
});

test("counts up to the limit, then refuses", async () => {
  const key = "test:steady";
  for (let i = 1; i <= 3; i++) {
    const r = await rateLimit(key, { limit: 3, windowMs: 60_000 });
    assert.equal(r.ok, true, `attempt ${i} must be allowed`);
    assert.equal(r.remaining, 3 - i);
  }
  const over = await rateLimit(key, { limit: 3, windowMs: 60_000 });
  assert.equal(over.ok, false);
  assert.equal(over.remaining, 0);
  assert.ok(over.retryAfterSec > 0, "a refusal must say how long to wait");
});

test("separate keys are separate buckets", async () => {
  await rateLimit("test:a", { limit: 1, windowMs: 60_000 });
  const a = await rateLimit("test:a", { limit: 1, windowMs: 60_000 });
  const b = await rateLimit("test:b", { limit: 1, windowMs: 60_000 });
  assert.equal(a.ok, false, "the exhausted key stays exhausted");
  assert.equal(b.ok, true, "a different key is untouched");
});

test("the count SURVIVES a restart", async () => {
  const key = "test:restart";
  for (let i = 0; i < 3; i++)
    await rateLimit(key, { limit: 3, windowMs: 60_000 });

  __resetTestDb();
  __setTestDb(db);

  const after = await rateLimit(key, { limit: 3, windowMs: 60_000 });
  assert.equal(after.ok, false, "a restart must not reset the allowance");
});

test("a closed window starts a fresh allowance", async () => {
  const key = "test:expiry";
  await rateLimit(key, { limit: 1, windowMs: 60_000 });
  assert.equal(
    (await rateLimit(key, { limit: 1, windowMs: 60_000 })).ok,
    false,
  );

  await pg.exec(
    `update rate_limits set reset_at = now() - interval '1 second'`,
  );

  const reopened = await rateLimit(key, { limit: 1, windowMs: 60_000 });
  assert.equal(reopened.ok, true, "the window closed, so the count restarts");
  assert.equal(reopened.remaining, 0);
});

test("concurrent attempts are all counted", async () => {
  const key = "test:concurrent";
  await Promise.all(
    Array.from({ length: 10 }, () =>
      rateLimit(key, { limit: 10, windowMs: 60_000 }),
    ),
  );
  const over = await rateLimit(key, { limit: 10, windowMs: 60_000 });
  assert.equal(over.ok, false, "ten attempts must consume the whole allowance");
});

test("the sweep removes closed windows and leaves open ones", async () => {
  await rateLimit("test:old", { limit: 5, windowMs: 60_000 });
  await pg.exec(
    `update rate_limits set reset_at = now() - interval '1 second'`,
  );
  await rateLimit("test:fresh", { limit: 5, windowMs: 60_000 });

  await sweepRateLimits();

  const rows = await pg.query<{ key: string }>(`select "key" from rate_limits`);
  assert.deepEqual(
    rows.rows.map((r) => r.key),
    ["test:fresh"],
  );
});

test("a limit of zero refuses the very first attempt", async () => {
  const r = await rateLimit("test:zero", { limit: 0, windowMs: 60_000 });
  assert.equal(r.ok, false);
});

test("a key no row can hold still counts instead of failing open", async () => {
  const keys = [
    `test:${randomBytes(4500).toString("base64")}`,
    "test:nul\0byte",
  ];
  for (const key of keys) {
    await rateLimit(key, { limit: 1, windowMs: 60_000 });
    const second = await rateLimit(key, { limit: 1, windowMs: 60_000 });
    assert.equal(second.ok, false, `refused at ${key.length} chars`);
  }
  const rows = await pg.query<{ key: string }>(`select "key" from rate_limits`);
  assert.ok(rows.rows.every((r) => r.key.length <= 200));
});

test("sign-in: past the hour's allowance an account waits, and a right password clears it", async () => {
  const email = "ada@acme.com";
  const attempt = async () => {
    const results = await Promise.all(
      loginAccountLimits(email).map((l) => rateLimit(l.key, l)),
    );
    return results.every((r) => r.ok);
  };
  const closeMinute = () =>
    pg.exec(
      `update rate_limits set reset_at = now() - interval '1 second' where key = 'login:email:${email}'`,
    );
  // Four bursts of 8, the minute's window closing between them.
  for (let burst = 0; burst < 4; burst++) {
    for (let i = 0; i < 8; i++) assert.equal(await attempt(), true);
    await closeMinute();
  }
  assert.equal(await attempt(), false, "the hour's allowance is spent");
  await clearLoginLimits(email);
  assert.equal(await attempt(), true);
});

test("a right code gives its attempt back, so an office on one address is not locked out", async () => {
  const opts = { limit: 2, windowMs: 60_000 };
  for (let i = 0; i < 5; i++) {
    assert.equal((await rateLimit("2fa:office", opts)).ok, true);
    await refundRateLimit("2fa:office");
  }
  await rateLimit("2fa:office", opts);
  await rateLimit("2fa:office", opts);
  assert.equal((await rateLimit("2fa:office", opts)).ok, false);
});
