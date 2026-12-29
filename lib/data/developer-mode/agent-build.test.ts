import { test, before, after, beforeEach, describe, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os, { tmpdir } from "node:os";
import path from "node:path";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { captureFetch } from "../../notify/fetch-capture-test-helpers";
import { __resetReleaseCacheForTests } from "../../agent/release";
import { setStoredPublicBaseUrl } from "../../public-url";
import { AGENT_VERSION } from "../../version";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
} from "../identity-test-helpers";
import { seedServerRow } from "../infra-test-helpers";
import { setCanaryReleases } from "../updates/release-channel";
import { markServerSeen } from "../servers/agent-handshake";
import {
  claimAgentUpdate,
  dropStaleAgentUpdates,
  getAgentUpdate,
  recordAgentUpdateFailure,
} from "../servers/agent-update-state";
import {
  __resetDevAgentForTest,
  devAgentFile,
  devAgentVersion,
  fleetAgentRelease,
} from "./agent-build";
import { setDeveloperMode } from "./settings";

const ADMIN = "admin1";
const A = "a".repeat(40);
const SUM = "f".repeat(64);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

// The agent's repository: `branch` has one commit with green lint and CI runs, any other is missing.
const github = (branch: string | null) => (url: string) => {
  if (url.includes("/releases/download/"))
    return new Response(`${SUM}  deplo-agent-linux-amd64\n`);
  if (!branch || !url.includes(`=${branch}`)) return json({}, 404);
  if (/\/(lint|ci)\.yml\/runs/.test(url))
    return json({
      workflow_runs: [
        {
          conclusion: "success",

          head_sha: A,
          head_commit: { message: "fix: x", timestamp: "2026-12-03T10:00:00Z" },
        },
      ],
    });
  return json([{ sha: A }]);
};

async function settled() {
  for (let i = 0; i < 100; i++) {
    const r = await fleetAgentRelease();
    if (r) return r;
    await new Promise((res) => setTimeout(res, 5));
  }
  throw new Error("the agent never settled");
}

describe("developer mode builds the server agent", () => {
  let db: TestDb;
  let pg: PGlite;

  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
  });

  after(async () => {
    __resetTestDb();
    __resetDevAgentForTest();
    setStoredPublicBaseUrl(null);
    await pg.close();
  });

  beforeEach(async () => {
    await pg.exec(TRUNCATE_IDENTITY);
    await pg.exec("delete from instance_settings");
    await pg.exec("TRUNCATE github_cache, github_limits");
    await seedIdentity(db, {
      users: [
        { id: ADMIN, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
      ],
    });
    process.env.DEPLO_DATA_DIR = await mkdtemp(
      path.join(tmpdir(), "agent-dev-"),
    );
    setStoredPublicBaseUrl("https://deplo.example.com");
    __resetReleaseCacheForTests();
    __resetDevAgentForTest(true);
    await runWithIdentity({ userId: ADMIN, teamId: TEAM_A }, async () => {
      await setCanaryReleases(true);
      await setDeveloperMode(true);
    });
  });

  test("a release build follows the pin", async () => {
    __resetDevAgentForTest(false);
    const capture = captureFetch(github("main"));
    try {
      assert.equal((await settled()).version, AGENT_VERSION);
    } finally {
      capture.restore();
    }
  });

  test("a branch the agent's repository does not have leaves the agent on the pin", async () => {
    const capture = captureFetch(github(null));
    try {
      assert.equal((await settled()).version, AGENT_VERSION);
      assert.equal(devAgentFile("deplo-agent-linux-amd64"), null);
    } finally {
      capture.restore();
    }
  });

  test("the branch's newest linted commit is what every server gets, from Deplo's own address", async () => {
    const out = path.join(
      process.env.DEPLO_DATA_DIR!,
      "agent-dev",
      devAgentVersion(A),
    );
    await mkdir(out, { recursive: true });
    await writeFile(
      path.join(out, "checksums.json"),
      JSON.stringify({ amd64: SUM, arm64: SUM }),
    );
    const capture = captureFetch(github("main"));
    try {
      const release = await settled();
      assert.equal(release.version, `${AGENT_VERSION}-0-g${A.slice(0, 7)}`);
      assert.deepEqual(release.binaries.arm64, {
        url: "https://deplo.example.com/api/agent/release/deplo-agent-linux-arm64",
        sha256: SUM,
      });
      assert.equal(
        devAgentFile("deplo-agent-linux-arm64"),
        path.join(out, "deplo-agent-linux-arm64"),
      );
      assert.equal(devAgentFile("../../etc/passwd"), null);
    } finally {
      capture.restore();
    }
  });

  test("an agent that went back from a broken build keeps the others waiting, until a newer build", async () => {
    const out = path.join(
      process.env.DEPLO_DATA_DIR!,
      "agent-dev",
      devAgentVersion(A),
    );
    await mkdir(out, { recursive: true });
    await writeFile(
      path.join(out, "checksums.json"),
      JSON.stringify({ amd64: SUM, arm64: SUM }),
    );
    await seedServerRow(db, {
      id: "srv_dev",
      agent: { certFingerprint: "fp", certPem: "pem", version: AGENT_VERSION },
    });
    const capture = captureFetch(github("main"));
    try {
      const { version } = await settled();
      const row = (await claimAgentUpdate("srv_dev", false, version))!;
      await recordAgentUpdateFailure(row, "no_return", "it went back");
      await markServerSeen("srv_dev", AGENT_VERSION);
      assert.equal((await getAgentUpdate("srv_dev"))?.failure, "no_return");
      await dropStaleAgentUpdates(version);
      assert.ok(await getAgentUpdate("srv_dev"));
      await dropStaleAgentUpdates(devAgentVersion("b".repeat(40)));
      assert.equal(await getAgentUpdate("srv_dev"), null);
    } finally {
      capture.restore();
    }
  });

  test("a commit built before the pin moved is built again, never reused", async () => {
    const stale = path.join(process.env.DEPLO_DATA_DIR!, "agent-dev", A);
    await mkdir(stale, { recursive: true });
    await writeFile(
      path.join(stale, "checksums.json"),
      JSON.stringify({ amd64: SUM, arm64: SUM }),
    );
    const freemem = mock.method(os, "freemem", () => 512 << 20);
    const logged = mock.method(console, "error", () => {});
    const capture = captureFetch(github("main"));
    try {
      for (let i = 0; i < 100 && logged.mock.callCount() === 0; i++) {
        assert.equal(await fleetAgentRelease(), null);
        await new Promise((res) => setTimeout(res, 5));
      }
      assert.match(
        String(logged.mock.calls[0]?.arguments[0]),
        /short of free memory/,
      );
      assert.equal(await fleetAgentRelease(), null);
    } finally {
      capture.restore();
      logged.mock.restore();
      freemem.mock.restore();
    }
  });

  test("a server short of memory builds no agent and fills no Activity", async () => {
    const freemem = mock.method(os, "freemem", () => 512 << 20);
    const logged = mock.method(console, "error", () => {});
    const activities = async () =>
      (
        await pg.query<{ n: number }>(
          "select count(*)::int as n from activities",
        )
      ).rows[0].n;
    const earlier = await activities();
    const capture = captureFetch(github("main"));
    try {
      assert.equal(await fleetAgentRelease(), null);
      for (let i = 0; i < 100 && logged.mock.callCount() === 0; i++)
        await new Promise((res) => setTimeout(res, 5));
      assert.match(
        String(logged.mock.calls[0]?.arguments[0]),
        /short of free memory/,
      );
      assert.equal(await fleetAgentRelease(), null);
      assert.ok(
        !capture.calls.some((c) => c.url.includes("codeload.github.com")),
      );
      assert.equal(await activities(), earlier);
    } finally {
      capture.restore();
      logged.mock.restore();
      freemem.mock.restore();
    }
  });

  test("boot, pages and routes share one build, so the file served is the one checksummed", async () => {
    const out = path.join(
      process.env.DEPLO_DATA_DIR!,
      "agent-dev",
      devAgentVersion(A),
    );
    await mkdir(out, { recursive: true });
    await writeFile(
      path.join(out, "checksums.json"),
      JSON.stringify({ amd64: SUM, arm64: SUM }),
    );
    // Next loads a module once per registry; a query string gives node a second copy the same way.
    const copy = "./agent-build.ts?registry=route";
    const other = (await import(copy)) as typeof import("./agent-build");
    const capture = captureFetch(github("main"));
    try {
      await settled();
      assert.equal(
        other.devAgentFile("deplo-agent-linux-amd64"),
        path.join(out, "deplo-agent-linux-amd64"),
      );
    } finally {
      capture.restore();
    }
  });
});
