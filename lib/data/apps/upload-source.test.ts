import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { gitConnections as gitConnectionsTable } from "../../db/schema/control-plane/integrations";
import { encryptSecret } from "../../crypto";
import { nowIso } from "../../ids";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { loadAppGraph } from "../app-graph-load";
import { setAppUpload } from "./settings";
import type { UploadArchive } from "../../types/app";

let db: TestDb;
let pg: PGlite;

const DEPLOYER = "user_deployer";
const APP = "prj_web";
const HOOK_URL = "https://deplo.example.com/api/git/webhook/wht_1";
const realFetch = globalThis.fetch;
const realPublicUrl = process.env.DEPLO_PUBLIC_URL;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  process.env.DEPLO_PUBLIC_URL = "https://deplo.example.com";
});

after(async () => {
  globalThis.fetch = realFetch;
  if (realPublicUrl === undefined) delete process.env.DEPLO_PUBLIC_URL;
  else process.env.DEPLO_PUBLIC_URL = realPublicUrl;
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table git_connections, activities, membership_capabilities, memberships, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: DEPLOYER,
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "deploy_apps"],
      },
    ],
  });
  await seedServer(db);
  await db.insert(gitConnectionsTable).values({
    id: "gitc_1",
    teamId: TEAM_A,
    provider: "gitlab",
    label: "Acme GitLab",
    baseUrl: "https://gitlab.acme.test",
    allowPrivateEndpoint: true,
    username: "oauth2",
    tokenEnc: encryptSecret("t"),
    webhookSecretEnc: encryptSecret("w"),
    webhookToken: "wht_1",
    accountLogin: "acme",
    avatarUrl: "",
    health: "ok",
    healthError: "",
    tokenExpiresAt: null,
    createdAt: nowIso(),
    createdBy: USER_1,
  });
  await seedApp(db, {
    id: APP,
    source: "git",
    repo: {
      provider: "gitlab",
      url: "https://gitlab.acme.test/acme/web",
      repo: "acme/web",
      branch: "main",
      connectionId: "gitc_1",
    },
  });
});

const UPLOAD: UploadArchive = {
  id: "upl_1",
  filename: "site.tar.gz",
  path: "/tmp/site.tar.gz",
  size: 10,
  uploadedAt: nowIso(),
};

test("a deployer cannot swap a git App's source for an archive", async () => {
  await runWithIdentity({ userId: DEPLOYER, teamId: TEAM_A }, () =>
    assert.rejects(() => setAppUpload(APP, UPLOAD), /permission/i),
  );
  assert.equal((await loadAppGraph(APP))?.source, "git");
});

test("leaving git for an upload takes the repository's webhook down", async () => {
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${String(input)}`);
    const body = String(input).endsWith("/hooks?per_page=100")
      ? [{ id: 7, url: HOOK_URL }]
      : {};
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
      setAppUpload(APP, UPLOAD),
    );
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal((await loadAppGraph(APP))?.source, "upload");
  assert.ok(
    calls.some((c) => c.startsWith("DELETE ") && c.includes("/hooks/7")),
    `the hook would keep firing deploys of a repository the App left: ${calls.join(", ")}`,
  );
});
