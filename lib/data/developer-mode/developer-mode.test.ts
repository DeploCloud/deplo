import { test, before, after, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { captureFetch } from "../../notify/fetch-capture-test-helpers";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
} from "../identity-test-helpers";
import { setCanaryReleases } from "../updates/release-channel";
import { activities } from "../../db/schema/control-plane/activity";
import { DEPLO_VERSION } from "../../version";
import {
  applyDeploUpdate,
  getUpdateInfo,
  listDeploReleases,
  updateTarget,
  type UpdateInfo,
} from "../updates";
import { PAGE_READ } from "../updates/deplo-github";
import { devBuildsOf, devUpdateFor, isPast, newerBuilds } from "./builds";
import { __setDevBuildForTest, besideReleases } from "./update";
import {
  developerMode,
  setDeveloperMode,
  setDeveloperModeBranch,
} from "./settings";

const ADMIN = "admin1";
const MEMBER = "member2";
const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const asUser = <T>(userId: string, fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId, teamId: TEAM_A }, fn);

describe("developer mode", () => {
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
    await pg.exec(TRUNCATE_IDENTITY);
    await pg.exec("delete from instance_settings");
    await pg.exec("TRUNCATE github_cache, github_limits");
    await seedIdentity(db, {
      users: [
        { id: ADMIN, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
        { id: MEMBER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
      ],
    });
  });

  test("commits green on lint and tests become builds: one per commit, newest first, the title off the first line", () => {
    const builds = devBuildsOf(
      [
        {
          conclusion: "success",

          head_sha: A,
          head_commit: {
            message: "fix: a\n\nwhy",
            timestamp: "2026-12-01T10:00:00Z",
          },
        },
        {
          conclusion: "success",

          head_sha: B,
          head_commit: {
            message: "feat: b",
            timestamp: "2026-12-01T12:00:00Z",
          },
        },
        {
          conclusion: "success",

          head_sha: A,
          head_commit: { message: "fix: a", timestamp: "2026-12-01T10:00:00Z" },
        },
        {
          conclusion: "success",

          head_sha: "main",
          head_commit: { message: "x", timestamp: "2026-12-01T13:00:00Z" },
        },
        { head_sha: C, head_commit: { message: "no date" } },
        {
          conclusion: "failure",
          head_sha: "d".repeat(40),
          head_commit: { message: "red", timestamp: "2026-12-01T14:00:00Z" },
        },
        {
          conclusion: "success",
          head_sha: "e".repeat(40),
          head_commit: {
            message: "lint ok, tests red",
            timestamp: "2026-12-01T15:00:00Z",
          },
        },
      ],
      [
        { conclusion: "success", head_sha: A },
        { conclusion: "success", head_sha: B },
        { conclusion: "success", head_sha: "main" },
        { conclusion: "failure", head_sha: "e".repeat(40) },
      ],
    );
    assert.deepEqual(
      builds.map((b) => [b.sha, b.title]),
      [
        [B, "feat: b"],
        [A, "fix: a"],
      ],
    );
    assert.equal(builds[1].message, "fix: a\n\nwhy");
  });

  test("newer goes by the branch's order, and every commit is newer than one off the branch", () => {
    const build = (sha: string, at: string) => ({
      sha,
      title: sha[0],
      message: sha[0],
      at,
    });
    // B was committed before A but pushed after it: the branch order says B is newer.
    const branch = {
      builds: [
        build(B, "2026-12-01T09:00:00Z"),
        build(A, "2026-12-01T10:00:00Z"),
      ],
      order: [B, C, A],
    };
    assert.deepEqual(
      newerBuilds(branch, A).map((b) => b.sha),
      [B],
    );
    assert.deepEqual(newerBuilds(branch, B), []);
    // A rewritten branch, or another one: the running commit is not on it.
    assert.deepEqual(
      newerBuilds(branch, "d".repeat(40)).map((b) => b.sha),
      [B, A],
    );
    assert.deepEqual(newerBuilds(branch, ""), []);
    // Offered by hand, but past the running commit only by date once that one is not on the branch.
    const [b, a] = branch.builds;
    assert.equal(isPast(b, branch, A, null), true);
    assert.equal(isPast(a, branch, B, null), false);
    const off = "d".repeat(40);
    assert.equal(isPast(a, branch, off, "2026-12-01T09:30:00Z"), true);
    assert.equal(isPast(b, branch, off, "2026-12-01T09:30:00Z"), false);
    assert.equal(isPast(a, branch, off, null), false);
  });

  test("a commit names the version it installs as, and waits on an update stop it has not passed", async () => {
    const build = {
      sha: A,
      title: "a",
      message: "a",
      at: "2026-12-01T10:00:00Z",
    };
    let pkg: unknown = {
      version: DEPLO_VERSION,
      deplo: { requiresStop: "0.9.0" },
    };
    const capture = captureFetch((url) =>
      json(
        url.endsWith("/_journal.json")
          ? { entries: [{ when: Number.MAX_SAFE_INTEGER }] }
          : pkg,
      ),
    );
    try {
      const waiting = await devUpdateFor(build, ["0.8.0"], PAGE_READ);
      assert.equal(waiting.version, DEPLO_VERSION);
      assert.match(waiting.blocked ?? "", /has to come after v0\.9\.0/);
      assert.ok(capture.calls[0].url.endsWith(`/${A}/package.json`));

      assert.equal(
        (await devUpdateFor(build, ["0.9.0"], PAGE_READ)).blocked,
        null,
      );

      pkg = { deplo: {} };
      await pg.exec("TRUNCATE github_cache");
      assert.match(
        (await devUpdateFor(build, [], PAGE_READ)).blocked ?? "",
        /Couldn't check/,
      );
    } finally {
      capture.restore();
    }
  });

  test("a member can neither read nor switch it", async () => {
    await assert.rejects(asUser(MEMBER, () => setDeveloperMode(true)));
    await assert.rejects(asUser(MEMBER, () => setDeveloperModeBranch("main")));
  });

  test("only an admin switches canary releases, and Activity says it once", async () => {
    await db.delete(activities);
    await assert.rejects(asUser(MEMBER, () => setCanaryReleases(true)));
    await asUser(ADMIN, () => setCanaryReleases(true));
    await asUser(ADMIN, () => setCanaryReleases(true));
    const trail = await db.select({ m: activities.message }).from(activities);
    assert.deepEqual(
      trail.map((r) => r.m),
      ["Turned on canary releases"],
    );
  });

  test("it turns on only over canary releases, and turning canary off turns it off", async () => {
    await assert.rejects(
      asUser(ADMIN, () => setDeveloperMode(true)),
      /Canary releases/,
    );
    await asUser(ADMIN, () => setCanaryReleases(true));
    assert.deepEqual(await asUser(ADMIN, () => setDeveloperMode(true)), {
      enabled: true,
      unlocked: true,
      branch: "main",
    });
    // Picking Canary leaves it unlocked; only stable takes it away.
    await asUser(ADMIN, () => setDeveloperMode(false));
    const canary = await developerMode();
    assert.deepEqual([canary.enabled, canary.unlocked], [false, true]);

    await asUser(ADMIN, () => setCanaryReleases(false));
    await asUser(ADMIN, () => setCanaryReleases(true));
    const back = await developerMode();
    assert.deepEqual([back.enabled, back.unlocked], [false, false]);
  });

  test("the branch has to be a name GitHub knows", async () => {
    await asUser(ADMIN, () => setCanaryReleases(true));
    await assert.rejects(
      asUser(ADMIN, () => setDeveloperModeBranch("canary")),
      /Developer mode is off/,
    );
    await asUser(ADMIN, () => setDeveloperMode(true));
    for (const bad of ["", "../main", "a..b", "feat/", "-x", "a b"])
      await assert.rejects(
        asUser(ADMIN, () => setDeveloperModeBranch(bad)),
        /not a branch name/,
      );

    let status = 404;
    const capture = captureFetch(() => json({}, status));
    try {
      await assert.rejects(
        asUser(ADMIN, () => setDeveloperModeBranch("nope")),
        /has no branch named nope/,
      );
      status = 200;
      const saved = await asUser(ADMIN, () =>
        setDeveloperModeBranch(" feat/dev-mode "),
      );
      assert.deepEqual(saved, {
        enabled: true,
        unlocked: true,
        branch: "feat/dev-mode",
      });
      assert.ok(capture.calls.at(-1)!.url.endsWith("/branches/feat/dev-mode"));
    } finally {
      capture.restore();
    }
    assert.equal((await developerMode()).branch, "feat/dev-mode");
  });

  test("Update installs only the commit Updates offers, and never one that waits on a stop", () => {
    const base = { next: null, error: undefined, stop: null, current: "0.8.0" };
    const dev = {
      sha: A,
      title: "a",
      message: "a",
      at: "",
      version: "0.9.0",
      blocked: null as string | null,
    };
    const info = (d: typeof dev | null) =>
      ({ ...base, dev: d }) as unknown as UpdateInfo;
    assert.deepEqual(updateTarget(info(dev), A), {
      version: "0.9.0",
      commit: A,
    });
    assert.throws(
      () => updateTarget(info(dev), B),
      /not the one developer mode offers/,
    );
    assert.throws(
      () => updateTarget(info(null), A),
      /not the one developer mode offers/,
    );
    assert.throws(
      () => updateTarget(info({ ...dev, blocked: "waits" }), A),
      /waits/,
    );
  });

  test("with developer mode off, no commit can be installed", async () => {
    const capture = captureFetch(() => json([]));
    try {
      await assert.rejects(
        asUser(ADMIN, () => applyDeploUpdate(A)),
        /not the one developer mode offers/,
      );
    } finally {
      capture.restore();
    }
  });

  test("Updates names its branch and the newest commit on it that passed every check", async () => {
    await asUser(ADMIN, () => setCanaryReleases(true));
    await asUser(ADMIN, () => setDeveloperMode(true));
    const capture = captureFetch((url) =>
      /\/actions\/workflows\/(lint|ci)\.yml\/runs/.test(url)
        ? json({
            workflow_runs: [
              {
                conclusion: "success",

                head_sha: C,
                head_commit: {
                  message: "c",
                  timestamp: "2026-12-01T13:00:00Z",
                },
              },
              {
                conclusion: "success",

                head_sha: B,
                head_commit: {
                  message: "b",
                  timestamp: "2026-12-01T12:00:00Z",
                },
              },
              {
                conclusion: "success",

                head_sha: A,
                head_commit: {
                  message: "a",
                  timestamp: "2026-12-01T10:00:00Z",
                },
              },
            ],
          })
        : url.includes("/commits?sha=main")
          ? json([{ sha: A }, { sha: B }])
          : json([]),
    );
    try {
      // C passed lint, then a force-push took it off the branch; A is its head despite B's later date.
      const info = await getUpdateInfo();
      assert.equal(info.devBranch, "main");
      assert.equal(info.devNewest, A);
      assert.ok(
        capture.calls.some((c) => c.url.includes("lint.yml/runs?branch=main")),
      );
    } finally {
      capture.restore();
    }
  });

  test("an old list GitHub would not renew says so instead of up to date", async () => {
    await asUser(ADMIN, () => setCanaryReleases(true));
    await asUser(ADMIN, () => setDeveloperMode(true));
    const now = { maxAgeMs: 0, priority: "person" } as const;
    const reset = Math.floor(Date.now() / 1000) + 600;
    let limited = false;
    const capture = captureFetch((url) => {
      if (!url.startsWith("https://api.github.com/")) return json([]);
      if (limited)
        return new Response("{}", {
          status: 403,
          headers: {
            "x-ratelimit-limit": "60",
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(reset),
          },
        });
      return json(
        url.includes("/runs?") ? { workflow_runs: [] } : [{ sha: A }],
      );
    });
    try {
      assert.equal((await getUpdateInfo(now)).error, undefined);
      limited = true;
      const info = await getUpdateInfo(now);
      assert.match(info.error ?? "", /hourly limit for this instance/);
      assert.equal(info.retryAt, new Date(reset * 1000).toISOString());
    } finally {
      capture.restore();
    }
  });

  test("commits join the changelog by date, and releases keep their version order", () => {
    const r = (tag: string, at: string, dev = false) => ({
      tag,
      name: tag,
      url: "",
      publishedAt: at,
      body: "",
      prerelease: !dev,
      dev,
      current: false,
      available: false,
    });
    // canary.4 was published again after canary.5.
    const releases = [
      r("v1.0.0-canary.5", "2026-12-05T10:00:00Z"),
      r("v1.0.0-canary.4", "2026-12-05T12:00:00Z"),
      r("v1.0.0-canary.3", "2026-12-04T10:00:00Z"),
    ];
    const commits = [
      r("aaaaaaa", "2026-12-04T12:00:00Z", true),
      r("bbbbbbb", "2026-12-06T10:00:00Z", true),
    ];
    assert.deepEqual(
      besideReleases(releases, commits).map((x) => x.tag),
      [
        "bbbbbbb",
        "v1.0.0-canary.5",
        "v1.0.0-canary.4",
        "aaaaaaa",
        "v1.0.0-canary.3",
      ],
    );
  });

  test("a commit that would take Deplo back is never installed", async () => {
    const build = { sha: A, title: "a", message: "a", at: "" };
    let version = "0.0.1";
    let when = Number.MAX_SAFE_INTEGER;
    const capture = captureFetch((url) =>
      json(
        url.endsWith("/_journal.json")
          ? { entries: [{ when }] }
          : { version, deplo: {} },
      ),
    );
    const blocked = async () => {
      await pg.exec("TRUNCATE github_cache");
      return (await devUpdateFor(build, [], PAGE_READ)).blocked;
    };
    try {
      // main was still on 0.9.2 while a release candidate ran: its installer knew nothing of the new setup.
      assert.match((await blocked()) ?? "", /is Deplo v0\.0\.1, older than/);

      version = DEPLO_VERSION;
      assert.equal(await blocked(), null);

      when = 1;
      assert.match(
        (await blocked()) ?? "",
        /changed by a commit newer than commit aaaaaaa/,
      );
    } finally {
      capture.restore();
    }
  });

  test("a dev build with developer mode off is offered the newest release, whatever its version", async () => {
    await asUser(ADMIN, () => setCanaryReleases(true));
    let tag = `v${DEPLO_VERSION}`;
    let journal: unknown = { entries: [{ when: Number.MAX_SAFE_INTEGER }] };
    const capture = captureFetch((url) =>
      url.includes("/releases?")
        ? json([{ tag_name: tag, published_at: "2020-01-01T00:00:00Z" }])
        : url.endsWith("/_journal.json")
          ? json(journal)
          : url.includes("raw.githubusercontent.com")
            ? json({ version: DEPLO_VERSION, deplo: {} })
            : json([]),
    );
    __setDevBuildForTest(true);
    try {
      assert.equal((await getUpdateInfo()).next, tag);
      const { releases } = await asUser(ADMIN, listDeploReleases);
      assert.deepEqual(
        releases.map((r) => [r.tag, r.available, r.current]),
        [[tag, true, false]],
      );
      tag = "v0.0.1";
      await pg.exec("TRUNCATE github_cache");
      assert.equal((await getUpdateInfo()).next, tag);

      // A release that predates a migration this database already ran would not boot on it.
      journal = { entries: [{ when: 1 }] };
      await pg.exec("TRUNCATE github_cache");
      const behind = await getUpdateInfo();
      assert.equal(behind.next, null);
      assert.equal(behind.updateAvailable, false);
      assert.equal(behind.stop?.version, tag);
      assert.match(behind.stop?.reason ?? "", /changed by a commit newer than/);
      assert.ok(
        capture.calls.some((c) =>
          c.url.endsWith(`/${tag}/lib/db/migrations/meta/_journal.json`),
        ),
      );
      journal = null;
      await pg.exec("TRUNCATE github_cache");
      assert.match(
        (await getUpdateInfo()).stop?.reason ?? "",
        /Couldn't check/,
      );
      await assert.rejects(
        asUser(ADMIN, () => applyDeploUpdate()),
        /Couldn't check/,
      );
      journal = { entries: [{ when: Number.MAX_SAFE_INTEGER }] };
      await pg.exec("TRUNCATE github_cache");
      await asUser(ADMIN, () => setDeveloperMode(true));
      assert.equal((await getUpdateInfo()).next, null);
      await asUser(ADMIN, () => setDeveloperMode(false));
      __setDevBuildForTest(false);
      assert.equal((await getUpdateInfo()).next, null);
    } finally {
      __setDevBuildForTest();
      capture.restore();
    }
  });
});
