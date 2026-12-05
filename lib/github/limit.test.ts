import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb } from "../db/test-harness";
import { __resetTestDb, __setTestDb } from "../db/client";
import { captureFetch } from "../notify/fetch-capture-test-helpers";
import {
  ANON,
  GithubLimitedError,
  githubRequest,
  installBucket,
} from "./limit";

const URL_ = "https://api.github.com/repos/acme/app";
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;

const answer = (status: number, headers: Record<string, string>, body = "") =>
  new Response(body, { status, headers });

describe("github budget", () => {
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
    await pg.exec("TRUNCATE github_limits");
  });

  test("a used-up budget is refused without asking GitHub again, until it resets", async () => {
    const capture = captureFetch(() =>
      answer(403, {
        "x-ratelimit-limit": "60",
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(inAnHour()),
      }),
    );
    try {
      await assert.rejects(
        githubRequest(URL_, { bucket: ANON }),
        (e) =>
          e instanceof GithubLimitedError &&
          /hourly limit for this instance is used up\. It resets in 60 minutes/.test(
            e.message,
          ),
      );
      await assert.rejects(
        githubRequest(URL_, { bucket: ANON }),
        GithubLimitedError,
      );
      assert.equal(capture.calls.length, 1);
      // Another budget is untouched.
      await assert.rejects(
        githubRequest(URL_, { bucket: installBucket("i1") }),
      );
      assert.equal(capture.calls.length, 2);
    } finally {
      capture.restore();
    }
  });

  test("automatic work stops at the reserve, a person's click still goes through", async () => {
    const capture = captureFetch(() =>
      answer(200, {
        "x-ratelimit-limit": "60",
        "x-ratelimit-remaining": "20",
        "x-ratelimit-reset": String(inAnHour()),
      }),
    );
    try {
      await githubRequest(URL_, { bucket: ANON });
      await assert.rejects(
        githubRequest(URL_, { bucket: ANON, githubPriority: "background" }),
        GithubLimitedError,
      );
      assert.equal((await githubRequest(URL_, { bucket: ANON })).status, 200);
      assert.equal(capture.calls.length, 2);
    } finally {
      capture.restore();
    }
  });

  test("a plain 403 is GitHub's answer; its secondary limit and a 429 wait", async () => {
    let next = answer(403, {}, "Resource not accessible");
    const capture = captureFetch(() => next);
    try {
      assert.equal((await githubRequest(URL_, { bucket: ANON })).status, 403);

      next = answer(403, {}, "You have exceeded a secondary rate limit");
      await assert.rejects(
        githubRequest(URL_, { bucket: ANON }),
        GithubLimitedError,
      );

      await pg.exec("TRUNCATE github_limits");
      next = answer(429, { "retry-after": "120" });
      const err = await githubRequest(URL_, { bucket: ANON }).catch((e) => e);
      assert.ok(err instanceof GithubLimitedError);
      const wait = Date.parse(err.until) - Date.now();
      assert.ok(wait > 110_000 && wait <= 120_000, String(wait));
    } finally {
      capture.restore();
    }
  });
});
