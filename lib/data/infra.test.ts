import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { activities as activitiesTable } from "../db/schema/control-plane/activity";
import {
  githubApps as githubAppsTable,
  githubInstallation as githubInstallationTable,
} from "../db/schema/control-plane/integrations";
import { servers as serversTable } from "../db/schema/control-plane/servers";
import { runWithIdentity } from "../auth/request-context";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "./identity-test-helpers";
import {
  TRUNCATE_INFRA,
  seedActivity,
  seedGithubApp,
  seedGithubInstallation,
  seedServerRow,
} from "./infra-test-helpers";
import { markServerSeen, observedTraefik } from "./servers/agent-handshake";
import { getServer, getServerById, listServers } from "./servers/roster";
import {
  listGithubApps,
  listGithubInstallations,
  upsertInstallation,
  removeGithubApp,
} from "./git/github";
import { getInstallationToken } from "../github/app";
import { encryptSecret } from "../crypto";
import { recordActivity, listActivity } from "./activity";
import { seedApp, seedServer } from "./app-graph-test-helpers";
import { apps as appsTable } from "../db/schema/control-plane/apps";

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

const T0 = "2026-01-01T00:00:00.000Z";

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_INFRA}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "user_2", teamId: TEAM_B, role: "owner" },
    ],
  });
});

const asUser1 = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

test("servers: listServers is creation-ordered; assembleServer rebuilds agent/bootstrap", async () => {
  await seedServerRow(db, {
    id: "srv_b",
    createdAt: "2026-02-02T00:00:00.000Z",
    agent: {
      certFingerprint: "fp",
      certPem: "pem",
      version: "1.0",
    },
  });
  await seedServerRow(db, {
    id: "srv_a",
    createdAt: "2026-01-01T00:00:00.000Z",
    bootstrap: {
      tokenHash: "th",
      expiresAt: "2099-01-01T00:00:00.000Z",
      usedAt: null,
    },
  });
  await asUser1(async () => {
    const list = await listServers();
    assert.deepEqual(
      list.map((s) => s.id),
      ["srv_a", "srv_b"],
      "by createdAt ascending",
    );
    const a = list.find((s) => s.id === "srv_a")!;
    assert.equal(a.agent, undefined);
    assert.equal(a.bootstrap?.tokenHash, "th");
    assert.equal(a.bootstrap?.usedAt, null);
    const b = list.find((s) => s.id === "srv_b")!;
    assert.equal(b.agent?.certFingerprint, "fp");
    assert.equal(b.agent?.version, "1.0");
    assert.equal(b.bootstrap, undefined);
  });
});

test("servers: getServer returns null for an unknown id", async () => {
  await asUser1(async () => {
    assert.equal(await getServer("nope"), null);
  });
});

test("servers: markServerSeen updates lastSeenAt + traefik, and pins version only when provisioned", async () => {
  await seedServerRow(db, {
    id: "srv_prov",
    traefikEnabled: false,
    agent: { certFingerprint: "fp", certPem: "p", version: "1.0" },
  });
  await seedServerRow(db, { id: "srv_unprov", traefikEnabled: false });

  await markServerSeen("srv_prov", "2.0", true);
  await markServerSeen("srv_unprov", "9.9", true);

  const prov = (await getServerById("srv_prov"))!;
  assert.equal(
    prov.agent?.version,
    "2.0",
    "provisioned server takes the new version",
  );
  assert.equal(prov.traefikEnabled, true);
  assert.notEqual(prov.lastSeenAt, undefined);

  const unprov = (await getServerById("srv_unprov"))!;
  assert.equal(
    unprov.agent,
    undefined,
    "unprovisioned server stays agent-less",
  );
  assert.equal(unprov.traefikEnabled, true, "traefik flag still updates");
});

test("servers: observedTraefik reports nothing when the Hello never looked", () => {
  assert.equal(
    observedTraefik({ dockerAvailable: true, traefikRunning: true }),
    true,
  );
  assert.equal(
    observedTraefik({ dockerAvailable: true, traefikRunning: false }),
    false,
  );
  assert.equal(
    observedTraefik({ dockerAvailable: false, traefikRunning: false }),
    undefined,
    "Docker down means unobserved, never a false verdict",
  );
});

test("servers: markServerSeen keeps the last-known traefik flag when nothing was observed", async () => {
  await seedServerRow(db, {
    id: "srv_dockerless",
    traefikEnabled: true,
    agent: { certFingerprint: "fp", certPem: "p", version: "1.0" },
  });

  await markServerSeen(
    "srv_dockerless",
    "2.0",
    observedTraefik({ dockerAvailable: false, traefikRunning: false }),
  );

  const row = (await getServerById("srv_dockerless"))!;
  assert.equal(
    row.traefikEnabled,
    true,
    "unobserved leaves the stored flag alone",
  );
  assert.equal(
    row.agent?.version,
    "2.0",
    "the rest of the heartbeat still lands",
  );
});

test("servers: markServerSeen swallows an unknown id (best-effort)", async () => {
  await markServerSeen("ghost", "1.0", true);
  const rows = await db.select().from(serversTable);
  assert.equal(rows.length, 0);
});

test("github: listGithubApps is team-scoped and folds in installations (no secrets)", async () => {
  await seedGithubApp(db, {
    id: "gha_a",
    teamId: TEAM_A,
    appId: 1,
    name: "AppA",
  });
  await seedGithubApp(db, {
    id: "gha_b",
    teamId: TEAM_B,
    appId: 2,
    name: "AppB",
  });
  await seedGithubInstallation(db, {
    id: "ghi_1",
    appId: "gha_a",
    installationId: 11,
  });

  await asUser1(async () => {
    const apps = await listGithubApps();
    assert.equal(apps.length, 1, "only the active team's app");
    assert.equal(apps[0]!.id, "gha_a");
    assert.equal(apps[0]!.installations.length, 1);
    assert.equal(apps[0]!.installations[0]!.installationId, 11);
    assert.equal(apps[0]!.installations[0]!.appName, "AppA");
    assert.equal("clientSecretEnc" in apps[0]!, false);
    assert.equal("privateKeyEnc" in apps[0]!, false);

    const installs = await listGithubInstallations();
    assert.equal(installs.length, 1);
    assert.equal(installs[0]!.id, "ghi_1");
    assert.equal(installs[0]!.appName, "AppA", "joined from the parent App");
  });
});

test("github: upsertInstallation is idempotent on the numeric id and keeps created_at", async () => {
  await seedGithubApp(db, { id: "gha_a", teamId: TEAM_A });
  await asUser1(async () => {
    const first = await upsertInstallation({
      appDbId: "gha_a",
      installationId: 77,
      accountLogin: "octo",
      accountType: "User",
      avatarUrl: "u1",
    });
    const second = await upsertInstallation({
      appDbId: "gha_a",
      installationId: 77,
      accountLogin: "octo-renamed",
      accountType: "Organization",
      avatarUrl: "u2",
    });
    assert.equal(second.id, first.id);
    assert.equal(second.accountLogin, "octo-renamed");
    assert.equal(second.accountType, "Organization");
    assert.equal(
      second.createdAt,
      first.createdAt,
      "created_at untouched on conflict",
    );
  });
  const rows = await db.select().from(githubInstallationTable);
  assert.equal(rows.length, 1, "still exactly one installation row");
});

test("github: upsertInstallation refuses an app owned by another team (cross-tenant)", async () => {
  await seedGithubApp(db, { id: "gha_b", teamId: TEAM_B });
  await asUser1(async () => {
    await assert.rejects(
      upsertInstallation({
        appDbId: "gha_b",
        installationId: 5,
        accountLogin: "x",
        accountType: "User",
        avatarUrl: "",
      }),
      /not found/,
    );
  });
});

test("github: removing an App takes it off its accounts, and its cached tokens stop working", async (t) => {
  const pem = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  await seedGithubApp(db, {
    id: "gha_a",
    teamId: TEAM_A,
    privateKeyEnc: encryptSecret(pem),
  });
  for (const n of [1, 2])
    await seedGithubInstallation(db, {
      id: `ghi_${n}`,
      appId: "gha_a",
      installationId: n,
    });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(`${init.method ?? "GET"} ${new URL(url).pathname}`);
    return init.method === "DELETE"
      ? new Response(null, { status: 204 })
      : Response.json({
          token: "ghs_1",
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        });
  });
  assert.equal(await getInstallationToken("ghi_1"), "ghs_1");
  calls.length = 0;
  await asUser1(() => removeGithubApp("gha_a"));
  assert.equal((await db.select().from(githubAppsTable)).length, 0);
  assert.equal(
    (await db.select().from(githubInstallationTable)).length,
    0,
    "installations cascade-deleted with the app",
  );
  assert.deepEqual(calls.sort(), [
    "DELETE /app/installations/1",
    "DELETE /app/installations/2",
  ]);
  await assert.rejects(getInstallationToken("ghi_1"), /installation/i);
});

test("github: reconnecting an account takes back the apps a removed App left behind", async () => {
  await seedServer(db);
  await seedGithubApp(db, { id: "gha_a", teamId: TEAM_A });
  await seedGithubInstallation(db, { id: "ghi_live", appId: "gha_a" });
  const app = async (
    id: string,
    repo: string,
    install: string,
    team = TEAM_A,
  ) => {
    await seedApp(db, { id, slug: id, teamId: team });
    await db
      .update(appsTable)
      .set({ source: "github", repoRepo: repo, repoInstallationId: install })
      .where(eq(appsTable.id, id));
  };
  await app("left", "Acme/web", "ghi_gone");
  await app("other", "someone/web", "ghi_gone");
  await app("linked", "acme/api", "ghi_live");
  await app("theirs", "acme/web", "ghi_gone", TEAM_B);
  await seedGithubApp(db, { id: "gha_b", teamId: TEAM_A, appId: 1001 });
  const installed = await asUser1(() =>
    upsertInstallation({
      appDbId: "gha_b",
      installationId: 9,
      accountLogin: "acme",
      accountType: "Organization",
      avatarUrl: "",
    }),
  );
  const rows = await db
    .select({ id: appsTable.id, install: appsTable.repoInstallationId })
    .from(appsTable);
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.install])), {
    left: installed.id,
    other: "ghi_gone",
    linked: "ghi_live",
    theirs: "ghi_gone",
  });
});

test("activities: recordActivity writes a relational row resolved to the explicit team", async () => {
  await asUser1(async () => {
    await recordActivity("member", "did X", "owner", null, TEAM_A);
    const list = await listActivity();
    assert.equal(list.length, 1);
    assert.equal(list[0]!.message, "did X");
    assert.equal(list[0]!.teamId, TEAM_A);
  });
});

test("activities: recordActivity stores an event no team owns with no team", async () => {
  await asUser1(async () => {
    await recordActivity("member", "no-team event", "owner", null, null);
  });
  const rows = await db.select().from(activitiesTable);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.teamId, null);
});

test("activities: listActivity is team-scoped, newest-first, and seq breaks a same-instant tie", async () => {
  await seedActivity(db, {
    id: "act_1",
    teamId: TEAM_A,
    createdAt: T0,
    message: "first",
  });
  await seedActivity(db, {
    id: "act_2",
    teamId: TEAM_A,
    createdAt: T0,
    message: "second",
  });
  await seedActivity(db, {
    id: "act_3",
    teamId: TEAM_A,
    createdAt: T0,
    message: "third",
  });
  await seedActivity(db, {
    id: "act_b",
    teamId: TEAM_B,
    createdAt: T0,
    message: "other team",
  });

  await asUser1(async () => {
    const list = await listActivity();
    assert.deepEqual(
      list.map((a) => a.id),
      ["act_3", "act_2", "act_1"],
      "newest-first by (createdAt DESC, seq DESC)",
    );
  });
});

test("github: a new App on the same account replaces the older one and takes its apps", async () => {
  await seedServer(db);
  await seedGithubApp(db, { id: "gha_old", teamId: TEAM_A, appId: 1 });
  await seedGithubInstallation(db, {
    id: "ghi_old",
    appId: "gha_old",
    installationId: 10,
    accountLogin: "Acme",
  });
  await seedGithubApp(db, { id: "gha_new", teamId: TEAM_A, appId: 2 });
  await seedApp(db, {
    id: "prj_web",
    repo: {
      provider: "github",
      url: "https://github.com/acme/web",
      repo: "acme/web",
      branch: "main",
      installationId: "ghi_old",
    },
  });
  // Another team on the same account is left alone.
  await seedGithubApp(db, { id: "gha_b", teamId: TEAM_B, appId: 3 });
  await seedGithubInstallation(db, {
    id: "ghi_b",
    appId: "gha_b",
    installationId: 30,
    accountLogin: "acme",
  });

  const installed = await asUser1(() =>
    upsertInstallation({
      appDbId: "gha_new",
      installationId: 20,
      accountLogin: "acme",
      accountType: "Organization",
      avatarUrl: "",
    }),
  );

  const [app] = await db.select().from(appsTable);
  assert.equal(app!.repoInstallationId, installed.id);
  const installs = await db.select().from(githubInstallationTable);
  assert.deepEqual(
    installs.map((i) => i.id).sort(),
    [installed.id, "ghi_b"].sort(),
  );
  const ghApps = await db.select().from(githubAppsTable);
  assert.deepEqual(ghApps.map((a) => a.id).sort(), ["gha_b", "gha_new"]);
});

test("github: an older App still on another account stays", async () => {
  await seedGithubApp(db, { id: "gha_old", teamId: TEAM_A, appId: 1 });
  await seedGithubInstallation(db, {
    id: "ghi_acme",
    appId: "gha_old",
    installationId: 10,
    accountLogin: "acme",
  });
  await seedGithubInstallation(db, {
    id: "ghi_other",
    appId: "gha_old",
    installationId: 11,
    accountLogin: "other",
  });
  await seedGithubApp(db, { id: "gha_new", teamId: TEAM_A, appId: 2 });
  await asUser1(() =>
    upsertInstallation({
      appDbId: "gha_new",
      installationId: 20,
      accountLogin: "acme",
      accountType: "Organization",
      avatarUrl: "",
    }),
  );
  const installs = await db.select().from(githubInstallationTable);
  assert.equal(
    installs.some((i) => i.id === "ghi_acme"),
    false,
  );
  assert.equal(
    installs.some((i) => i.id === "ghi_other"),
    true,
  );
  const ghApps = await db.select().from(githubAppsTable);
  assert.equal(
    ghApps.some((a) => a.id === "gha_old"),
    true,
  );
});
