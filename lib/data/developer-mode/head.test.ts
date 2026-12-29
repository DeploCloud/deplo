import {
  test,
  before,
  after,
  beforeEach,
  afterEach,
  describe,
} from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  captureFetch,
  type FetchCapture,
} from "../../notify/fetch-capture-test-helpers";
import { PRERELEASE_READ } from "../updates/deplo-github";
import { listDevBuilds } from "./builds";

const OLD = "a".repeat(40);
const NEW = "b".repeat(40);

type Conclusion = "success" | "failure" | null;

describe("following a branch by its head", () => {
  let pg: PGlite;
  let capture: FetchCapture;
  let head: string | null;
  let order: string[];
  let lint: Record<string, Conclusion>;
  let ci: Record<string, Conclusion>;

  before(async () => {
    const made = await makeTestDb();
    pg = made.pg;
    __setTestDb(made.db);
  });

  after(async () => {
    __resetTestDb();
    await pg.close();
  });

  beforeEach(async () => {
    await pg.exec("TRUNCATE github_cache, github_limits");
    head = OLD;
    order = [OLD];
    lint = { [OLD]: "success" };
    ci = { [OLD]: "success" };
    const runs = (of: Record<string, Conclusion>) =>
      Response.json({
        workflow_runs: order
          .filter((sha) => sha in of)
          .map((sha) => ({
            head_sha: sha,
            conclusion: of[sha],
            head_commit: {
              message: sha[0],
              timestamp: "2026-12-01T10:00:00Z",
            },
          })),
      });
    capture = captureFetch((url) => {
      if (url.endsWith("/git-upload-pack"))
        return head
          ? new Response(
              `0042${NEW.replace(/b/g, "f")} refs/heads/canary-2\n003f${head} refs/heads/canary\n0000`,
            )
          : new Response("", { status: 503 });
      if (url.includes("/lint.yml/")) return runs(lint);
      if (url.includes("/ci.yml/")) return runs(ci);
      return Response.json(order.map((sha) => ({ sha })));
    });
  });

  afterEach(() => capture.restore());

  // The newest commit offered, and what the check asked GitHub's API for.
  async function check() {
    const from = capture.calls.length;
    const listed = await listDevBuilds("canary", PRERELEASE_READ);
    assert.ok(!("error" in listed));
    const api = capture.calls
      .slice(from)
      .flatMap((c) => c.url.match(/lint\.yml|ci\.yml|\/commits/) ?? [])
      .sort();
    return { newest: listed.builds[0]?.sha, api };
  }

  const age = (minutes: number) =>
    pg.exec(
      `update github_cache set fetched_at = fetched_at - interval '${minutes} minutes'`,
    );

  test("a commit is offered at the first check after its CI, and a settled branch costs no API reads", async () => {
    assert.equal((await check()).newest, OLD);
    assert.deepEqual(await check(), { newest: OLD, api: [] });
    await age(20);
    assert.deepEqual(await check(), { newest: OLD, api: [] });

    head = NEW;
    order = [NEW, OLD];
    lint[NEW] = null;
    assert.deepEqual(await check(), {
      newest: OLD,
      api: ["/commits", "ci.yml", "lint.yml"],
    });
    lint[NEW] = "success";
    ci[NEW] = null;
    assert.deepEqual(await check(), {
      newest: OLD,
      api: ["ci.yml", "lint.yml"],
    });
    ci[NEW] = "success";
    assert.deepEqual(await check(), { newest: NEW, api: ["ci.yml"] });
    assert.deepEqual(await check(), { newest: NEW, api: [] });
  });

  test("a head that never runs CI stops being asked about every minute", async () => {
    head = NEW;
    order = [NEW, OLD];
    await check();
    assert.deepEqual((await check()).api, ["ci.yml", "lint.yml"]);
    await age(31);
    assert.deepEqual((await check()).api, ["ci.yml", "lint.yml"]);
    assert.deepEqual((await check()).api, []);
  });

  test("a red head waits for its re-run without a read a minute", async () => {
    ci[OLD] = "failure";
    assert.equal((await check()).newest, undefined);
    assert.deepEqual((await check()).api, []);
    ci[OLD] = "success";
    await age(10);
    assert.deepEqual(await check(), { newest: OLD, api: ["ci.yml"] });
  });

  test("with git not answering, the lists are read as before", async () => {
    head = null;
    assert.equal((await check()).newest, OLD);
    assert.deepEqual((await check()).api, []);
    await age(10);
    assert.deepEqual((await check()).api, ["/commits", "ci.yml", "lint.yml"]);
  });
});
