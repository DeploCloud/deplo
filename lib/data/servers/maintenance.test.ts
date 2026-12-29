import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq, ne } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { TRUNCATE_PROJECT_GRAPH, seedApp } from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import { seedServerRow } from "../infra-test-helpers";
import { holdKeyedLock } from "../keyed-mutex";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  canonicalTimezone,
  serverHostInfo,
  setServerTimezone,
  restartServerWorkloads,
  restartServerTraefik,
  restartDeploPanel,
} from "./maintenance";

let db: TestDb;
let pg: PGlite;

const REMOTE = "srv_remote";
const REMOTE_IP = "192.0.2.10";
const SELF_IP = "192.0.2.200";
const SELF = "srv_self";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  process.env.DEPLO_SERVER_IP = SELF_IP;
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table databases, activities, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: "user_member",
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
      },
    ],
  });
  await seedServerRow(db, {
    id: REMOTE,
    name: "remote-1",
    ip: REMOTE_IP,
    host: REMOTE_IP,
  });
  await seedServerRow(db, {
    id: SELF,
    name: "this-host",
    ip: SELF_IP,
    deploHost: true,
    host: SELF_IP,
  });
});

const asAdmin = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const asMember = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: "user_member", teamId: TEAM_A }, fn);

test("every entry point is instance-admin only", async () => {
  const calls: Array<[string, () => Promise<unknown>]> = [
    ["serverHostInfo", () => serverHostInfo(REMOTE)],
    ["setServerTimezone", () => setServerTimezone(REMOTE, "Europe/Rome")],
    ["restartServerWorkloads", () => restartServerWorkloads(REMOTE)],
    ["restartServerTraefik", () => restartServerTraefik(REMOTE)],
    ["restartDeploPanel", () => restartDeploPanel(SELF)],
  ];
  for (const [name, call] of calls) {
    await assert.rejects(
      () => asMember(call),
      /instance admin/i,
      `${name} must be instance-admin gated`,
    );
  }
});

test("an unknown server is rejected, not dialed", async () => {
  await assert.rejects(
    () => asAdmin(() => serverHostInfo("srv_nope")),
    /not found/i,
  );
  await assert.rejects(
    () => asAdmin(() => restartServerWorkloads("srv_nope")),
    /not found/i,
  );
});

test("a bogus timezone is rejected before the host is dialed", async () => {
  for (const bad of [
    "",
    "   ",
    "Mars/Olympus",
    "../../etc/passwd",
    "UTC+1",
    "+05:30",
    "-08:00",
  ]) {
    await assert.rejects(
      () => asAdmin(() => setServerTimezone(REMOTE, bad)),
      /not a timezone/i,
      `${bad || "(empty)"} must be refused`,
    );
  }
});

test("an alias reaches the host as its canonical name", async () => {
  assert.equal(canonicalTimezone("europe/rome"), "Europe/Rome");
  assert.equal(canonicalTimezone("US/Eastern"), "America/New_York");
  assert.equal(canonicalTimezone("  Europe/Rome  "), "Europe/Rome");
  assert.equal(canonicalTimezone("UTC"), "UTC");
  assert.equal(canonicalTimezone("+05:30"), null);
  assert.equal(canonicalTimezone("Mars/Olympus"), null);
  assert.equal(canonicalTimezone(""), null);
});

test("a real IANA zone passes validation and goes on to the host", async () => {
  for (const good of [
    "Europe/Rome",
    "America/Argentina/Salta",
    "UTC",
    "Asia/Kathmandu",
  ]) {
    await assert.rejects(
      () => asAdmin(() => setServerTimezone(REMOTE, good)),
      (e: Error) => {
        assert.doesNotMatch(
          e.message,
          /not a timezone/i,
          `${good} must be accepted`,
        );
        return true;
      },
    );
  }
});

test("only the host running Deplo can restart the Deplo panel", async () => {
  await assert.rejects(
    () => asAdmin(() => restartDeploPanel(REMOTE)),
    /does not run the Deplo panel/i,
  );
  await assert.rejects(
    () => asAdmin(() => restartDeploPanel(SELF)),
    (e: Error) => {
      assert.doesNotMatch(e.message, /does not run the Deplo panel/i);
      return true;
    },
  );
});

test("restarting workloads skips the stopped ones and never touches another server's", async () => {
  await seedApp(db, {
    id: "prj_live",
    slug: "live",
    serverId: REMOTE,
    status: "active",
  });
  await seedApp(db, {
    id: "prj_off",
    slug: "off",
    serverId: REMOTE,
    status: "idle",
  });
  await seedApp(db, {
    id: "prj_other",
    slug: "other",
    serverId: SELF,
    status: "active",
  });
  await seedDatabase(db, {
    id: "db_live",
    name: "pg",
    serverId: REMOTE,
    status: "running",
  });

  const report = await asAdmin(() => restartServerWorkloads(REMOTE));

  assert.equal(report.skipped, 1);
  assert.equal(report.restarted, 0);
  assert.equal(
    report.failures.length,
    2,
    "each live workload is reported on its own",
  );
  const names = report.failures.map((f) => f.name).sort();
  assert.deepEqual(names, ["pg", "prj_live"]);
  assert.ok(
    !names.includes("prj_other"),
    "another server's workloads must not be touched",
  );
  assert.deepEqual(report.failures.map((f) => f.kind).sort(), [
    "app",
    "database",
  ]);
  assert.ok(report.failures.every((f) => f.error));
});

test("a server with nothing on it reports an empty restart rather than failing", async () => {
  const report = await asAdmin(() => restartServerWorkloads(REMOTE));
  assert.deepEqual(report, { restarted: 0, skipped: 0, failures: [] });
});

test("a failed deploy is restarted; a deploy in flight is left to finish", async () => {
  await seedApp(db, {
    id: "prj_err",
    slug: "err",
    serverId: REMOTE,
    status: "error",
  });
  await seedApp(db, {
    id: "prj_build",
    slug: "build",
    serverId: REMOTE,
    status: "building",
  });
  await seedApp(db, {
    id: "prj_queued",
    slug: "queued",
    serverId: REMOTE,
    status: "queued",
  });
  await seedApp(db, {
    id: "prj_stopping",
    slug: "stopping",
    serverId: REMOTE,
    status: "stopping",
  });
  await seedDatabase(db, {
    id: "db_err",
    name: "pg-err",
    serverId: REMOTE,
    status: "error",
  });
  await seedDatabase(db, {
    id: "db_new",
    name: "pg-new",
    serverId: REMOTE,
    status: "provisioning",
  });
  await seedDatabase(db, {
    id: "db_off",
    name: "pg-off",
    serverId: REMOTE,
    status: "stopped",
  });

  const report = await asAdmin(() => restartServerWorkloads(REMOTE));

  assert.equal(
    report.skipped,
    5,
    "building, queued, stopping, provisioning, stopped",
  );
  assert.deepEqual(
    report.failures.map((f) => f.name).sort(),
    ["pg-err", "prj_err"],
    "the two red workloads are attempted, not written off as stopped",
  );
});

function recordStacks(
  onStop: (slug: string) => Promise<void> = async () => {},
) {
  const calls: string[] = [];
  const agent = {
    stopStack: async (slug: string) => {
      calls.push(`stop:${slug}`);
      await onStop(slug);
      return { ok: true, error: "" };
    },
    startStack: async (slug: string) => {
      calls.push(`start:${slug}`);
      return { ok: true, error: "" };
    },
    close: () => {},
  };
  __setAgentConnectorForTest(async () => agent as unknown as AgentConnection);
  return calls;
}

test("an App being restored, and a database something is working on, are left alone", async () => {
  await seedApp(db, {
    id: "prj_restoring",
    slug: "restoring",
    serverId: REMOTE,
    status: "restoring",
  });
  await seedDatabase(db, {
    id: "db_moving",
    name: "pg",
    serverId: REMOTE,
    status: "running",
  });
  const calls = recordStacks();
  const release = await holdKeyedLock("db_moving");
  try {
    const report = await asAdmin(() => restartServerWorkloads(REMOTE));
    assert.deepEqual(report, { restarted: 0, skipped: 2, failures: [] });
    assert.deepEqual(calls, []);
  } finally {
    release();
    __setAgentConnectorForTest();
  }
});

test("an App stopped while the restart was working through the others stays stopped", async () => {
  for (const slug of ["one", "two"])
    await seedApp(db, {
      id: `prj_${slug}`,
      slug,
      serverId: REMOTE,
      status: "active",
    });
  const calls = recordStacks(async (slug) => {
    await db
      .update(appsTable)
      .set({ status: "idle" })
      .where(ne(appsTable.slug, slug));
  });
  try {
    const report = await asAdmin(() => restartServerWorkloads(REMOTE));
    assert.equal(report.restarted, 1);
    assert.equal(report.skipped, 1);
    assert.equal(calls.length, 2);
  } finally {
    __setAgentConnectorForTest();
  }
});

test("host details obey the team's two-factor policy, like every action here", async () => {
  await db
    .update(teamsTable)
    .set({ requireTwoFactor: true })
    .where(eq(teamsTable.id, TEAM_A));
  await assert.rejects(
    () => asAdmin(() => serverHostInfo(REMOTE)),
    /two-factor/i,
  );
});
