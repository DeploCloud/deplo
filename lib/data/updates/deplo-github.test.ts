import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb } from "../../db/test-harness";
import { __resetTestDb, __setTestDb } from "../../db/client";
import { captureFetch } from "../../notify/fetch-capture-test-helpers";
import { PAGE_READ, readDeploGithub } from "./deplo-github";

const API = "https://api.github.com/repos/DeploCloud/deplo";

const json = (body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { headers });

describe("Deplo's own GitHub reads", () => {
  let pg: PGlite;

  before(async () => {
    const t = await makeTestDb();
    pg = t.pg;
    __setTestDb(t.db);
  });

  after(async () => {
    __resetTestDb();
    await pg.close();
  });

  beforeEach(async () => {
    await pg.exec("TRUNCATE github_cache, github_limits");
  });

  const age = (hours: number) =>
    pg.exec(
      `UPDATE github_cache SET fetched_at = now() - interval '${hours} hours'`,
    );

  test("a fresh copy answers alone; an old one asks GitHub whether it changed", async () => {
    let next: Response = json({ n: 1 }, { etag: '"v1"' });
    const capture = captureFetch(() => next);
    try {
      assert.deepEqual((await readDeploGithub(`${API}/a`, PAGE_READ)).json, {
        n: 1,
      });
      await readDeploGithub(`${API}/a`, PAGE_READ);
      assert.equal(capture.calls.length, 1);

      await age(2);
      next = new Response(null, { status: 304 });
      const again = await readDeploGithub(`${API}/a`, PAGE_READ);
      assert.deepEqual(again.json, { n: 1 });
      assert.equal(capture.calls[1].headers["If-None-Match"], '"v1"');
    } finally {
      capture.restore();
    }
  });

  test("while GitHub refuses, the last answer is served and says when to ask again", async () => {
    let limited = false;
    const reset = Math.floor(Date.now() / 1000) + 600;
    const capture = captureFetch(() =>
      limited
        ? new Response("", {
            status: 403,
            headers: {
              "x-ratelimit-remaining": "0",
              "x-ratelimit-reset": String(reset),
            },
          })
        : json(["v1"]),
    );
    try {
      limited = true;
      await assert.rejects(
        readDeploGithub(`${API}/none`, PAGE_READ),
        /hourly limit/,
      );
      await pg.exec("TRUNCATE github_limits");
      limited = false;
      await readDeploGithub(`${API}/b`, PAGE_READ);
      await age(2);
      limited = true;
      const stale = await readDeploGithub(`${API}/b`, PAGE_READ);
      assert.deepEqual(stale.json, ["v1"]);
      assert.match(stale.stale ?? "", /hourly limit/);
      assert.equal(stale.limitedUntil, new Date(reset * 1000).toISOString());
    } finally {
      capture.restore();
    }
  });

  test("the copy stays small: an answer too large is not kept, and the least read go first", async () => {
    const capture = captureFetch((url) =>
      url.endsWith("/big") ? json("x".repeat(600 * 1024)) : json(1),
    );
    try {
      await readDeploGithub(`${API}/big`, PAGE_READ);
      for (let i = 0; i < 205; i++)
        await readDeploGithub(`${API}/r${i}`, PAGE_READ);
      const rows = await pg.query<{ url: string }>(
        "SELECT url FROM github_cache",
      );
      assert.equal(rows.rows.length, 200);
      assert.ok(!rows.rows.some((r) => r.url.endsWith("/big")));
    } finally {
      capture.restore();
    }
  });
});
