import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __resetTestDb, __setTestDb } from "../db/client";
import {
  appPreviews as appPreviewsTable,
  deployments,
} from "../db/schema/control-plane/deployments";
import { encryptSecret } from "../crypto";
import {
  seedIdentity,
  TEAM_A,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../data/identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedPreview,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../data/app-graph-test-helpers";
import {
  seedGithubApp,
  seedGithubInstallation,
} from "../data/infra-test-helpers";
import { stopDeploymentRun } from "../data/deployments/cancel-and-delete";
import { withKeyedLock } from "../data/keyed-mutex";

import {
  __disablePreviewCommentsForTest,
  flushPendingPreviewComments,
  previewCommentBody,
  retryTransient,
  syncPreviewComment,
} from "./preview-comment";
import { DEFAULT_BRAND, setCurrentBrand } from "../branding/current";
import { TransientGithubError } from "../github/pull-requests";

const at = {
  url: "http://blog-pr-42-abc123-0a000001.deplo.site",
  host: "blog-pr-42-abc123-0a000001.deplo.site",
  buildLogUrl: "https://deplo.example.com/acme/apps/blog/deployments/dpl_1",
};

test("ready is the only state that links the preview", () => {
  const ready = previewCommentBody({ state: { kind: "ready" }, ...at });
  assert.ok(ready.includes(`[${at.host}](${at.url})`));
  for (const state of [
    { kind: "building" as const },
    { kind: "failed" as const },
    { kind: "canceled" as const },
    { kind: "destroyed" as const },
    { kind: "awaiting-approval" as const },
    { kind: "evicted" as const, max: 3 },
    { kind: "moved" as const },
    { kind: "refused" as const, reason: "no" },
  ]) {
    const body = previewCommentBody({ state, ...at });
    assert.ok(!body.includes(at.url), `${state.kind} must not link a dead URL`);
    assert.ok(body.includes("Not deployed") || body.includes("Waiting for"));
  }
});

test("the comment names the instance's brand, never Deplo", () => {
  setCurrentBrand({ ...DEFAULT_BRAND, name: "Acme Cloud" });
  try {
    for (const state of [
      { kind: "ready" as const },
      { kind: "awaiting-approval" as const },
      { kind: "evicted" as const, max: 3 },
      { kind: "moved" as const },
    ]) {
      const body = previewCommentBody({ state, ...at });
      assert.ok(body.includes("### Acme Cloud preview"));
      assert.ok(!/\bDeplo\b/.test(body), body);
    }
  } finally {
    setCurrentBrand(DEFAULT_BRAND);
  }
});

test("an evicted preview says which limit stopped it and how to get it back", () => {
  const body = previewCommentBody({
    state: { kind: "evicted", max: 3 },
    ...at,
  });
  assert.ok(body.includes("| Stopped |"));
  assert.ok(body.includes("limit of 3"));
  assert.ok(body.includes("Redeploy"));
});

test("a preview stopped by a server move says so, not the limit", () => {
  const body = previewCommentBody({ state: { kind: "moved" }, ...at });
  assert.ok(body.includes("moved to another server"));
  assert.ok(!body.includes("limit"));
});

test("the build log link is optional and never a placeholder host", () => {
  const none = previewCommentBody({
    state: { kind: "ready" },
    ...at,
    buildLogUrl: null,
  });
  assert.ok(!none.includes("Build logs"));
  const some = previewCommentBody({ state: { kind: "ready" }, ...at });
  assert.ok(some.includes(`[Build logs](${at.buildLogUrl})`));
});

test("a transient GitHub failure is asked again, a definitive one is not", async () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => {
    waits.push(ms);
  };
  let calls = 0;
  const flaky = async () => {
    calls++;
    if (calls < 3) throw new TransientGithubError("502");
    return 42;
  };
  assert.equal(await retryTransient(flaky, [1, 2, 3], sleep), 42);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [1, 2]);

  let permanent = 0;
  await assert.rejects(
    () =>
      retryTransient(
        async () => {
          permanent++;
          throw new Error("403");
        },
        [1, 2],
        sleep,
      ),
    /403/,
  );
  assert.equal(permanent, 1, "a refusal is not asked twice");

  let exhausted = 0;
  await assert.rejects(
    () =>
      retryTransient(
        async () => {
          exhausted++;
          throw new TransientGithubError("still down");
        },
        [1],
        sleep,
      ),
    /still down/,
  );
  assert.equal(exhausted, 2, "one retry per delay, then give up");
});

describe("a comment GitHub held back", () => {
  let db: TestDb;
  let pg: PGlite;
  const realFetch = globalThis.fetch;

  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    __disablePreviewCommentsForTest(false);
  });

  after(async () => {
    globalThis.fetch = realFetch;
    __resetTestDb();
    await pg.close();
  });

  test("is kept as the newest state and posted once GitHub answers again", async () => {
    await pg.exec(`${TRUNCATE_IDENTITY} ${TRUNCATE_PROJECT_GRAPH}
      truncate table github_installation, github_apps, github_limits cascade;`);
    await seedIdentity(db, {
      users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
    });
    await seedServer(db);
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    await seedGithubApp(db, {
      id: "gha_c",
      teamId: TEAM_A,
      privateKeyEnc: encryptSecret(
        privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      ),
    });
    await seedGithubInstallation(db, { id: "ghi_c", appId: "gha_c" });
    await seedApp(db, {
      id: "app_c",
      repo: {
        provider: "github",
        url: "https://github.com/o/r",
        repo: "o/r",
        branch: "main",
        installationId: "ghi_c",
      },
    });
    await seedPreview(db, { id: "pv_c", appId: "app_c", prNumber: 7 });

    let limited = true;
    const posted: string[] = [];
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const url = String(input);
      if (url.endsWith("/access_tokens"))
        return Response.json({ token: "ghs_c", expires_at: "2999-01-01" });
      if (limited)
        return new Response("", {
          status: 403,
          headers: {
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 600),
          },
        });
      posted.push(JSON.parse(String(init?.body)).body);
      return Response.json({ id: 77 }, { status: 201 });
    }) as typeof fetch;

    const pending = async () =>
      (
        await db
          .select({
            kind: appPreviewsTable.commentPending,
            commentId: appPreviewsTable.commentId,
          })
          .from(appPreviewsTable)
          .where(eq(appPreviewsTable.id, "pv_c"))
      )[0];

    await syncPreviewComment("pv_c", { kind: "building" });
    await syncPreviewComment("pv_c", { kind: "ready" });
    assert.equal((await pending()).kind, "ready");

    await flushPendingPreviewComments();
    assert.deepEqual(posted, [], "nothing is asked again before the reset");
    assert.equal((await pending()).kind, "ready");

    limited = false;
    await pg.exec("truncate table github_limits");
    await flushPendingPreviewComments();
    assert.equal(posted.length, 1);
    assert.match(posted[0], /\| Ready \|/);
    assert.deepEqual(await pending(), { kind: null, commentId: 77 });
  });

  test("two builds starting at once share one comment, and a deleted one is replaced once", async () => {
    await db.update(appPreviewsTable).set({ commentId: null });
    const calls: string[] = [];
    let next = 90;
    let deleted = false;
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const url = String(input);
      if (url.endsWith("/access_tokens"))
        return Response.json({ token: "ghs_c", expires_at: "2999-01-01" });
      const method = String(init?.method);
      calls.push(method);
      if (method === "PATCH")
        return deleted && url.endsWith("/90")
          ? new Response("", { status: 404 })
          : Response.json({});
      return Response.json({ id: next++ }, { status: 201 });
    }) as typeof fetch;
    await Promise.all([
      syncPreviewComment("pv_c", { kind: "building" }),
      syncPreviewComment("pv_c", { kind: "building" }),
    ]);
    assert.deepEqual(calls.splice(0), ["POST", "PATCH"]);
    deleted = true;
    await syncPreviewComment("pv_c", { kind: "ready" });
    await syncPreviewComment("pv_c", { kind: "ready" });
    assert.deepEqual(calls, ["PATCH", "POST", "PATCH"]);
  });

  test("a stopped build does not leave the comment at Building", async () => {
    const posted: string[] = [];
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      if (String(input).endsWith("/access_tokens"))
        return Response.json({ token: "ghs_c", expires_at: "2999-01-01" });
      posted.push(JSON.parse(String(init?.body)).body);
      return Response.json({ id: 77 }, { status: 201 });
    }) as typeof fetch;
    await seedDeployment(db, {
      id: "dpl_c",
      appId: "app_c",
      status: "building",
      previewId: "pv_c",
      prNumber: 7,
      environment: "preview",
    });
    for (const [before, says] of [
      [null, "Stopped"],
      ["active", "Ready"],
      ["error", "Failed"],
    ] as const) {
      await db.update(deployments).set({ status: "building" });
      await db.update(appPreviewsTable).set({
        status: "building",
        statusBeforeDeploy: before,
        latestDeploymentId: "dpl_c",
      });
      await stopDeploymentRun("dpl_c", "app_c");
      // Same line as the comment, so this one ends after it.
      await withKeyedLock("preview-comment:pv_c", async () => {});
      assert.match(posted.splice(0).join(), new RegExp(`\\| ${says} \\|`));
    }
  });
});
