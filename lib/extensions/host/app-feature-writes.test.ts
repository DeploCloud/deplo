import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { apps } from "../../db/schema/control-plane/apps";
import { cronRuns } from "../../db/schema/control-plane/crons";
import {
  appBasicAuthUsers,
  domains,
} from "../../db/schema/control-plane/domains";
import { envVars } from "../../db/schema/control-plane/env-vars";
import { extensionDecisions } from "../../db/schema/control-plane/extensions";
import { securityIgnores } from "../../db/schema/control-plane/security-updates";
import { FakeAgent } from "../../data/crons/cron-test-helpers";
import { TEAM_A, USER_1 } from "../../data/identity-test-helpers";
import {
  __resetCronConnector,
  __setCronConnector,
} from "../../crons/runner/agent";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import { runWorker } from "../worker-run";
import { stopHost } from "./process";
import {
  APP_A,
  READS,
  install,
  probeDepx,
  seedInstance,
} from "./host-test-helpers";

const WRITES = [
  "folders.create",
  "apps.move",
  "domains.write",
  "domains.delete",
  "apps.env.write",
  "apps.env.delete",
  "apps.basic_auth.write",
  "apps.crons.manage",
  "apps.previews.manage",
  "apps.security.ignore",
];
const VIEWER = "user_viewer";
const MEMBER = "user_member";

let db: TestDb;
let pg: PGlite;
let probe: string;
const depx = probeDepx({
  permissions: [...READS, ...WRITES, "cron"],
  actions: { call: "view", env: "manage_env" },
});

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  // A server with no stack for the app: a route change waits for its next deploy.
  __setAgentConnectorForTest(
    async () =>
      ({
        readStack: async () => ({ exists: false }),
        close: () => {},
      }) as never,
  );
});

after(async () => {
  stopHost();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  await seedInstance(db, [
    { id: VIEWER, teamId: TEAM_A, role: "viewer" },
    { id: MEMBER, teamId: TEAM_A, role: "member" },
  ]);
  probe = await install(depx);
});

type Attempt = { ok: boolean; value?: unknown; code?: string };

// A click by the owner unless told otherwise.
const call = async (
  action: string,
  input: unknown,
  by: { userId?: string; fn?: string } = {},
): Promise<Attempt> => {
  const o = await runWorker(
    probe,
    { group: "functions", name: by.fn ?? "call" },
    {
      trigger: "ui",
      teamId: TEAM_A,
      userId: by.userId ?? USER_1,
      input: { action, input },
    },
  );
  if (!o.ok) return { ok: false, code: (o as { code?: string }).code };
  return o.value as Attempt;
};

const done = { ok: true, value: null };
const keys = (v: unknown) => Object.keys(v as object).sort();

test("domains: an add to a compose App with no service or port goes where its primary domain does", async () => {
  await db
    .update(apps)
    .set({
      source: "compose",
      compose:
        "services:\n  web:\n    image: nginx\n  api:\n    image: nginx\n",
    })
    .where(eq(apps.id, APP_A));
  const add = async (name: string, more = {}) => {
    const r = await call("domains.write", {
      op: "add",
      appId: APP_A,
      name,
      ...more,
    });
    if (!r.ok) return r.code;
    const [row] = await db.select().from(domains).where(eq(domains.name, name));
    return [row.service, row.port, row.isPrimary];
  };
  await db.update(domains).set({ service: "web", port: 8080 });
  assert.deepEqual(await add("b.example.com"), ["web", 8080, false]);
  // What the caller says is never mixed with the primary's.
  assert.deepEqual(await add("c.example.com", { service: "api", port: 81 }), [
    "api",
    81,
    false,
  ]);
  assert.equal(await add("d.example.com", { service: "api" }), "BAD_INPUT");
  assert.equal(await add("d.example.com", { port: 81 }), "BAD_INPUT");
  await db.delete(domains);
  assert.equal(await add("d.example.com"), "BAD_INPUT");
});

test("domains: an add returns the v1 Domain; update, verify, primary and delete return null", async () => {
  const add = await call("domains.write", {
    op: "add",
    appId: APP_A,
    name: "beta.example.com",
    port: 8080,
  });
  assert.ok(add.ok, JSON.stringify(add));
  const d = add.value as { id: string; teamId: string; name: string };
  assert.deepEqual(keys(d), [
    "appId",
    "createdAt",
    "https",
    "id",
    "name",
    "pathPrefix",
    "primary",
    "redirectTo",
    "status",
    "teamId",
  ]);
  assert.deepEqual([d.teamId, d.name], [TEAM_A, "beta.example.com"]);

  assert.deepEqual(
    await call("domains.write", { op: "update", id: d.id, port: 9090 }),
    done,
  );
  const [row] = await db.select().from(domains).where(eq(domains.id, d.id));
  assert.equal(row.port, 9090);
  assert.deepEqual(
    await call("domains.write", { op: "verify", id: "dom_a" }),
    done,
  );
  assert.deepEqual(
    await call("domains.write", { op: "primary", id: "dom_a" }),
    done,
  );
  assert.deepEqual(await call("domains.delete", { id: d.id }), done);
  assert.equal(
    (await db.select().from(domains).where(eq(domains.id, d.id))).length,
    0,
  );
});

test("variables: a set returns the variable with its id and never a secret's value", async () => {
  const set = await call("apps.env.write", {
    op: "set",
    appId: APP_A,
    key: "API_KEY",
    value: "s3cret",
  });
  assert.ok(set.ok, JSON.stringify(set));
  const v = set.value as { id: string };
  assert.deepEqual(set.value, {
    id: v.id,
    key: "API_KEY",
    value: null,
    secret: true,
  });
  const plain = await call("apps.env.write", {
    op: "set",
    appId: APP_A,
    key: "MODE",
    value: "prod",
    secret: false,
  });
  assert.equal((plain.value as { value: string }).value, "prod");

  // The id apps.env.read gives is the one the note and the delete take.
  const read = await call("apps.env.read", { appId: APP_A });
  const ids = (read.value as { id: string; key: string }[]).map((e) => e.key);
  assert.ok(ids.includes("API_KEY"));
  assert.deepEqual(
    await call("apps.env.write", { op: "note", id: v.id, note: "for x" }),
    done,
  );
  assert.deepEqual(
    await call("apps.env.write", {
      op: "import",
      appId: APP_A,
      blob: "A=1\nB=2\nTOKEN=over",
    }),
    { ok: true, value: { added: 2, skippedSecrets: 1 } },
  );
  assert.deepEqual(await call("apps.env.delete", { id: v.id }), done);
  const left = await db
    .select({ key: envVars.key, note: envVars.note })
    .from(envVars)
    .where(eq(envVars.appId, APP_A));
  assert.deepEqual(left.map((e) => e.key).sort(), [
    "A",
    "B",
    "MODE",
    "PORT",
    "TOKEN",
  ]);
});

test("basic auth: an add returns the login without its password; update and remove return null", async () => {
  const add = await call("apps.basic_auth.write", {
    op: "add",
    appId: APP_A,
    username: "ops",
    password: "Correct-Horse-9-Battery",
  });
  assert.ok(add.ok, JSON.stringify(add));
  const u = add.value as { id: string };
  assert.deepEqual(keys(u), [
    "appId",
    "createdAt",
    "id",
    "updatedAt",
    "username",
  ]);
  assert.deepEqual(
    await call("apps.basic_auth.write", {
      op: "update",
      id: u.id,
      password: "Another-Long-7-Passphrase",
    }),
    done,
  );
  assert.deepEqual(
    await call("apps.basic_auth.write", { op: "remove", id: u.id }),
    done,
  );
  assert.equal((await db.select().from(appBasicAuthUsers)).length, 0);
});

test("crons: a create returns the job, a run answers at once with its run, the rest return null", async () => {
  const agent = new FakeAgent();
  __setCronConnector(agent.connector);
  try {
    const c = await call("apps.crons.manage", {
      op: "create",
      appId: APP_A,
      name: "nightly",
      command: "true",
      schedule: "0 3 * * *",
    });
    assert.ok(c.ok, JSON.stringify(c));
    const job = c.value as { id: string; appId: string; enabled: boolean };
    assert.deepEqual([job.appId, job.enabled], [APP_A, true]);
    assert.ok(!("databaseId" in job) && !("user" in job));
    assert.deepEqual(
      await call("apps.crons.manage", {
        op: "update",
        id: job.id,
        schedule: "0 4 * * *",
      }),
      done,
    );
    // The app's switch is off until it is turned on.
    const off = await call("apps.crons.manage", { op: "run", id: job.id });
    assert.equal(off.code, "BAD_INPUT");
    assert.deepEqual(
      await call("apps.crons.manage", {
        op: "switch",
        appId: APP_A,
        enabled: true,
      }),
      done,
    );
    assert.equal(
      (await db.select().from(apps).where(eq(apps.id, APP_A)))[0].cronEnabled,
      true,
    );
    const run = await call("apps.crons.manage", { op: "run", id: job.id });
    assert.ok(run.ok, JSON.stringify(run));
    const { runId } = run.value as { accepted: true; runId: string };
    assert.equal(
      (await db.select().from(cronRuns).where(eq(cronRuns.id, runId))).length,
      1,
    );
    assert.equal(
      (await call("apps.crons.manage", { op: "cancel", id: "cronrun_none" }))
        .code,
      "NOT_FOUND",
    );
    assert.deepEqual(
      await call("apps.crons.manage", { op: "delete", id: job.id }),
      done,
    );
  } finally {
    __resetCronConnector();
  }
});

test("previews and security updates change and return null", async () => {
  assert.deepEqual(
    await call("apps.previews.manage", {
      op: "settings",
      appId: APP_A,
      enabled: true,
      maxActive: 3,
    }),
    done,
  );
  const [row] = await db.select().from(apps).where(eq(apps.id, APP_A));
  assert.deepEqual([row.previewEnabled, row.previewMaxActive], [true, 3]);
  // No pull request to build without a GitHub repository, and no such preview.
  assert.equal(
    (
      await call("apps.previews.manage", {
        op: "deploy",
        appId: APP_A,
        prNumber: 1,
      })
    ).code,
    "BAD_INPUT",
  );
  assert.equal(
    (await call("apps.previews.manage", { op: "destroy", id: "prv_none" }))
      .code,
    "NOT_FOUND",
  );

  const vuln = { appId: APP_A, vulnIds: ["CVE-2026-1"] };
  assert.deepEqual(
    await call("apps.security.ignore", { op: "ignore", ...vuln, days: 30 }),
    done,
  );
  assert.equal((await db.select().from(securityIgnores)).length, 1);
  assert.deepEqual(
    await call("apps.security.ignore", { op: "unignore", ...vuln }),
    done,
  );
  assert.equal((await db.select().from(securityIgnores)).length, 0);
});

test("a person without the function's capability is FORBIDDEN, a hidden app NOT_FOUND, an input off the MCP shape BAD_INPUT", async () => {
  const r = await call(
    "apps.env.write",
    { op: "set", appId: APP_A, key: "X", value: "y" },
    { userId: VIEWER, fn: "env" },
  );
  assert.deepEqual([r.ok, r.code], [false, "FORBIDDEN"]);
  const [denied] = await db
    .select({ reason: extensionDecisions.reason })
    .from(extensionDecisions)
    .where(eq(extensionDecisions.action, "env"));
  assert.equal(denied.reason, "the person lacks the function's permission");

  const f = await call("folders.create", { name: "Private" });
  const folderId = (f.value as { id: string }).id;
  assert.ok((await call("apps.move", { appId: APP_A, folderId })).ok);
  const hidden = await call(
    "domains.write",
    { op: "add", appId: APP_A, name: "x.example.com" },
    { userId: MEMBER },
  );
  assert.equal(hidden.code, "NOT_FOUND");

  for (const [action, input] of [
    [
      "domains.write",
      { op: "add", appId: APP_A, name: "t.example.com", tunnel: true },
    ],
    [
      "apps.env.write",
      { op: "set", appId: APP_A, key: "K", value: "v", targets: [] },
    ],
    [
      "apps.crons.manage",
      {
        op: "create",
        appId: APP_A,
        kind: "database",
        name: "n",
        command: "c",
        schedule: "* * * * *",
      },
    ],
    ["apps.previews.manage", { op: "env", appId: APP_A, key: "K", value: "v" }],
    [
      "apps.security.ignore",
      { op: "ignore", databaseId: "db_alpha", vulnIds: ["CVE-1"] },
    ],
  ] as const)
    assert.equal((await call(action, input)).code, "BAD_INPUT", action);
  const offShape = await db
    .select({ action: extensionDecisions.action })
    .from(extensionDecisions)
    .where(
      and(
        eq(extensionDecisions.decision, "deny"),
        eq(extensionDecisions.action, "apps.security.ignore"),
      ),
    );
  assert.equal(offShape.length, 1);
});

test("activity names the person, through the extension", async () => {
  assert.ok(
    (
      await call("apps.env.write", {
        op: "set",
        appId: APP_A,
        key: "AUDIT",
        value: "1",
      })
    ).ok,
  );
  const rows = await db
    .select({
      actorUserId: activities.actorUserId,
      actorExtension: activities.actorExtension,
    })
    .from(activities)
    .where(and(eq(activities.appId, APP_A), eq(activities.type, "env")));
  assert.deepEqual(rows, [{ actorUserId: USER_1, actorExtension: "probe" }]);
});
