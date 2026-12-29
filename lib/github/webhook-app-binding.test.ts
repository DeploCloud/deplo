import { test, before, after, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync } from "node:crypto";

import { NextRequest } from "next/server";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb, getDb } from "../db/client";
import { encryptSecret } from "../crypto";
import { activities } from "../db/schema/control-plane/activity";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { deployments as deploymentsTable } from "../db/schema/control-plane/deployments";
import { seedIdentity, TEAM_A, TEAM_B } from "../data/identity-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../data/app-graph-test-helpers";
import {
  __resetQueueForTest,
  __setRunnerForTest,
} from "../deploy/deploy-queue";
import {
  githubApps as githubAppsTable,
  githubInstallation as githubInstallationTable,
} from "../db/schema/control-plane/integrations";
import {
  memberships,
  membershipCapabilities,
} from "../db/schema/control-plane/access-control";
import { GET as connectCallback } from "../../app/api/github/callback/route";
import { GET as installSetup } from "../../app/api/github/setup/route";
import { POST } from "../../app/api/github/webhook/route";
import { signConnectState } from "./manifest";
import { runWithIdentity } from "../auth/request-context";
import { listGitBranches, listGitRepos } from "../data/git-connections";
import { listInstallationRepos, listRepoBranches } from "./repos";

let db: TestDb;
let pg: PGlite;
const T0 = "2026-01-01T00:00:00.000Z";

const ATTACKER_APP_NUMERIC = 111111;
const ATTACKER_SECRET = "attacker-webhook-secret";
const VICTIM_APP_NUMERIC = 222222;
const VICTIM_SECRET = "victim-webhook-secret";
const VICTIM_INSTALL_NUMERIC = 77777777;
const VICTIM_REPO = "victimorg/private-app";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setRunnerForTest(async () => {});
});

after(async () => {
  __resetQueueForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table github_installation, github_apps, rate_limits restart identity cascade;
    truncate table membership_capabilities, memberships, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: "u_victim", teamId: TEAM_A, role: "owner" },
      { id: "u_attacker", teamId: TEAM_B, role: "owner" },
    ],
  });
  await seedServer(db, "srv_1");

  const enc = (v: string) => encryptSecret(v).replace(/'/g, "''");
  await pg.exec(`
    insert into github_apps (id, team_id, app_id, slug, name, client_id, client_secret_enc, webhook_secret_enc, private_key_enc, html_url, created_at)
      values ('gha_attacker','${TEAM_B}',${ATTACKER_APP_NUMERIC},'atk','atk','cid1','${enc("cs")}','${enc(ATTACKER_SECRET)}','${enc("pk")}','https://x','${T0}');
    insert into github_apps (id, team_id, app_id, slug, name, client_id, client_secret_enc, webhook_secret_enc, private_key_enc, html_url, created_at)
      values ('gha_victim','${TEAM_A}',${VICTIM_APP_NUMERIC},'vic','vic','cid2','${enc("cs")}','${enc(VICTIM_SECRET)}','${enc("pk")}','https://x','${T0}');
    insert into github_installation (id, app_id, installation_id, account_login, account_type, avatar_url, created_at)
      values ('ghi_victim','gha_victim',${VICTIM_INSTALL_NUMERIC},'victimorg','Organization','','${T0}');
  `);

  await seedApp(db, {
    id: "prj_victim",
    teamId: TEAM_A,
    slug: "victim",
    serverId: "srv_1",
    source: "github",
  });
  await pg.exec(`
    update apps set auto_deploy = true,
                    repo_installation_id = 'ghi_victim',
                    repo_repo = '${VICTIM_REPO}',
                    repo_branch = 'main',
                    repo_trigger_type = 'push'
      where id = 'prj_victim';
  `);
});

function pushDelivery(
  secret: string,
  targetAppId: number,
  delivery?: string,
): Request {
  return signed(secret, targetAppId, "push", pushOf(), delivery);
}

function pushOf(
  repository: { id?: number; full_name: string } = { full_name: VICTIM_REPO },
  installation = VICTIM_INSTALL_NUMERIC,
) {
  return {
    ref: "refs/heads/main",
    repository,
    installation: { id: installation },
    pusher: { name: "someone" },
    head_commit: { message: "push" },
  };
}

function signed(
  secret: string,
  targetAppId: number,
  event: string,
  payload: object,
  delivery?: string,
): Request {
  const body = JSON.stringify(payload);
  return new Request("https://deplo.test/api/github/webhook", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-github-hook-installation-target-id": String(targetAppId),
      "x-hub-signature-256":
        "sha256=" + createHmac("sha256", secret).update(body).digest("hex"),
      "x-github-event": event,
      ...(delivery ? { "x-github-delivery": delivery } : {}),
    },
  });
}

const deployments = () => getDb().select().from(deploymentsTable);

test("a delivery signed by another App triggers nothing on this installation", async () => {
  const res = await POST(pushDelivery(ATTACKER_SECRET, ATTACKER_APP_NUMERIC));
  // Acknowledged like any delivery Deplo cannot act on: a 4xx would confirm the caller guessed the installation id.
  assert.equal(res.status, 200);
  assert.deepEqual(await deployments(), []);
});

test("the App's OWN installation still deploys", async () => {
  const res = await POST(pushDelivery(VICTIM_SECRET, VICTIM_APP_NUMERIC));
  assert.equal(res.status, 200);
  const rows = await deployments();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].appId, "prj_victim");
});

describe("a repository renamed or moved on GitHub", () => {
  const send = (event: string, payload: object) =>
    POST(signed(VICTIM_SECRET, VICTIM_APP_NUMERIC, event, payload));
  const victim = async () => {
    const rows = await getDb()
      .select({
        repo: appsTable.repoRepo,
        url: appsTable.repoUrl,
        githubId: appsTable.repoGithubId,
        install: appsTable.repoInstallationId,
      })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_victim"));
    return rows[0]!;
  };

  test("keeps deploying under its new name", async () => {
    await send("push", pushOf({ id: 9, full_name: VICTIM_REPO }));
    assert.equal((await victim()).githubId, 9);
    await send("push", pushOf({ id: 9, full_name: "victimorg/renamed" }));
    assert.equal((await deployments()).length, 2);
    assert.deepEqual(await victim(), {
      repo: "victimorg/renamed",
      url: "https://github.com/victimorg/renamed",
      githubId: 9,
      install: "ghi_victim",
    });
    await send("push", pushOf({ id: 10, full_name: "victimorg/renamed" }));
    assert.equal(
      (await deployments()).length,
      2,
      "another repository that took the name is not this app's",
    );
  });

  test("is followed to another account of the team, and never into another team", async () => {
    await send("installation_repositories", {
      installation: { id: VICTIM_INSTALL_NUMERIC },
      repositories_added: [{ id: 9, full_name: VICTIM_REPO }],
    });
    assert.equal((await victim()).githubId, 9);
    await pg.exec(`
      insert into github_installation (id, app_id, installation_id, account_login, account_type, avatar_url, created_at)
        values ('ghi_new','gha_victim',5,'neworg','Organization','','${T0}'),
               ('ghi_attacker','gha_attacker',6,'atk','Organization','','${T0}');`);
    const moved = { id: 9, full_name: "atk/private-app" };
    await POST(
      signed(ATTACKER_SECRET, ATTACKER_APP_NUMERIC, "push", pushOf(moved, 6)),
    );
    assert.equal((await victim()).repo, VICTIM_REPO);
    assert.equal((await deployments()).length, 0);

    await send("push", pushOf({ id: 9, full_name: "neworg/private-app" }, 5));
    assert.equal((await victim()).repo, "neworg/private-app");
    assert.equal((await victim()).install, "ghi_new");
    assert.equal((await deployments()).length, 1);
  });
});

// The id travels in a header GitHub does not sign: whoever recorded the delivery can change it.
test("a delivery replayed with its signature deploys once, whatever id it claims", async () => {
  for (const id of ["d-1", "d-1", "d-2", undefined]) {
    const res = await POST(pushDelivery(VICTIM_SECRET, VICTIM_APP_NUMERIC, id));
    assert.equal(res.status, 200);
  }
  assert.equal((await deployments()).length, 1);
});

test("a delivery that failed is taken in when GitHub sends it again", async () => {
  const push = () => pushDelivery(VICTIM_SECRET, VICTIM_APP_NUMERIC);
  await pg.exec("alter table app_build rename to app_build_away");
  await assert.rejects(POST(push()));
  await pg.exec("alter table app_build_away rename to app_build");
  assert.equal(await (await POST(push())).text(), "ok");
  assert.equal((await deployments()).length, 1);
});

test("a push that could not start its deploy is told in Activity, and can be sent again", async () => {
  const push = () => pushDelivery(VICTIM_SECRET, VICTIM_APP_NUMERIC);
  await pg.exec("update apps set suspended_at = now()");
  await assert.rejects(POST(push()), /started no deploy/);
  const told = await db
    .select({ appId: activities.appId, actor: activities.actor })
    .from(activities)
    .where(eq(activities.messageKey, "deploy.pushNotDeployed"));
  assert.deepEqual(told, [{ appId: "prj_victim", actor: "someone" }]);
  await pg.exec("update apps set suspended_at = null");
  assert.equal(await (await POST(push())).text(), "ok");
  assert.equal((await deployments()).length, 1);
});

test("GitHub connects to the team it was started in, not the last one visited", async () => {
  await db.insert(memberships).values({
    id: "mem_victim_b",
    userId: "u_victim",
    teamId: TEAM_B,
    role: "member",
    createdAt: T0,
  });
  await db
    .insert(membershipCapabilities)
    .values({ membershipId: "mem_victim_b", capability: "manage_git" });
  const pem = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs1", format: "pem" })
    .toString();
  const real = globalThis.fetch;
  globalThis.fetch = async (input) =>
    String(input).includes("/conversions")
      ? Response.json({
          id: 333,
          slug: "new-app",
          name: "New app",
          client_id: "cid3",
          client_secret: "cs",
          webhook_secret: "ws",
          pem,
          html_url: "https://github.com/apps/new-app",
        })
      : Response.json({
          id: 444,
          account: { login: "neworg", type: "Organization", avatar_url: "" },
        });
  // Another tab opened team B meanwhile, so B is the one the browser's cookie names.
  const inB = <T>(fn: () => Promise<T>) =>
    runWithIdentity(
      { userId: "u_victim", teamId: TEAM_B, sessionId: "sess_1" },
      fn,
    );
  try {
    const state = signConnectState("u_victim", TEAM_A, "/alpha/settings/git");
    await inB(() =>
      connectCallback(
        new NextRequest(
          `https://deplo.test/api/github/callback?code=c&state=${state}`,
        ),
      ),
    );
    const apps = await getDb().select().from(githubAppsTable);
    assert.equal(apps.find((a) => a.appId === 333)?.teamId, TEAM_A);

    await inB(() =>
      installSetup(
        new NextRequest(
          "https://deplo.test/api/github/setup?installation_id=444",
        ),
      ),
    );
    const installs = await getDb().select().from(githubInstallationTable);
    assert.ok(installs.some((i) => i.installationId === 444));
  } finally {
    globalThis.fetch = real;
  }
});

// `gitRepos` is loggedIn-only, so the team check has to live in the data layer.
test("listing repos/branches refuses another team's installation id (IDOR)", async () => {
  await runWithIdentity({ userId: "u_attacker", teamId: TEAM_B }, async () => {
    await assert.rejects(
      () => listInstallationRepos("ghi_victim"),
      /installation not found/i,
    );
    await assert.rejects(
      () => listRepoBranches("ghi_victim", "victimorg/private-app"),
      /installation not found/i,
    );
    await assert.rejects(
      () => listGitRepos("ghi_victim"),
      /installation not found/i,
    );
    await assert.rejects(
      () => listGitBranches("ghi_victim", "victimorg/private-app"),
      /installation not found/i,
    );
  });
  await runWithIdentity({ userId: "u_victim", teamId: TEAM_A }, async () => {
    await assert.rejects(
      () => listInstallationRepos("ghi_victim"),
      (e: Error) => !/installation not found/i.test(e.message),
    );
  });
});

test("a body signed with the wrong secret is still a 401", async () => {
  const res = await POST(pushDelivery(ATTACKER_SECRET, VICTIM_APP_NUMERIC));
  assert.equal(res.status, 401);
  assert.deepEqual(await deployments(), []);
});

test("a repository's branches are listed past the first hundred", async (t) => {
  const real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  await db.update(githubAppsTable).set({
    privateKeyEnc: encryptSecret(
      privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    ),
  });
  const names = Array.from({ length: 130 }, (_, i) => `b${i}`);
  globalThis.fetch = (async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/access_tokens"))
      return Response.json({ token: "ghs_x", expires_at: "2999-01-01" });
    const from = (Number(url.searchParams.get("page") ?? 1) - 1) * 100;
    return Response.json(
      names.slice(from, from + 100).map((name) => ({ name })),
    );
  }) as typeof fetch;
  const branches = await runWithIdentity(
    { userId: "u_victim", teamId: TEAM_A },
    () => listRepoBranches("ghi_victim", "victimorg/private-app"),
  );
  assert.equal(branches.length, 130);
});
