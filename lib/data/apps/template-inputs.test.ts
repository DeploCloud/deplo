import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { envVars } from "../../db/schema";
import { runWithIdentity } from "../../auth/request-context";
import { decryptSecret } from "../../crypto";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { seedServer, TRUNCATE_PROJECT_GRAPH } from "../app-graph-test-helpers";
import { createAppFromTemplate } from "./create-from-template";
import { getCurrentUser } from "../../auth/current-user";
import { getActiveTeamId, reachableCapabilities } from "../../membership";
import { runGraphql } from "../../mcp/execute";
import type { GraphQLContext } from "../../graphql/context";

let db: TestDb;
let pg: PGlite;

const variant = {
  name: "Default",
  slug: "default",
  shortDescription: "A chat app that talks to your own AI provider.",
  description: "A chat app that talks to the AI provider you choose.",
  category: {
    name: "AI",
    slug: "ai",
    icon: "sparkles",
    description: "Assistants, models and the tools around them.",
  },
  developedBy: { label: "Acme", url: "https://example.com" },
  links: { website: "https://example.com" },
  lastUpdate: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  logo: null,
  accent: null,
  images: [],
  inputs: [
    { env: "API_KEY", label: "API key", help: "Your key.", secret: true },
  ],
  files: {
    config: "/files/keyed/default/template.toml",
    compose: "/files/keyed/default/docker-compose.yml",
  },
};
const files: Record<string, string> = {
  "/templates/keyed": JSON.stringify({
    name: "Keyed",
    slug: "keyed",
    logo: null,
    accent: null,
    variants: [variant],
  }),
  "/files/keyed/default/template.toml":
    '[variables]\nAPI_KEY = ""\nMODEL = "small"\n',
  "/files/keyed/default/docker-compose.yml":
    "services:\n  chat:\n    image: acme/chat:1\n    environment:\n      KEY: ${API_KEY}\n",
};

before(async () => {
  process.env.DEPLO_TEMPLATES_API_URL = "https://templates.example.com";
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  globalThis.fetch = (async (input: string) => {
    const body = files[new URL(input).pathname];
    return body === undefined
      ? new Response("missing", { status: 404 })
      : new Response(body);
  }) as typeof fetch;
});

const asUser1 = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

test("a template with an input is refused until it has a value", async () => {
  await assert.rejects(
    asUser1(() => createAppFromTemplate({ templateSlug: "keyed" })),
    /API_KEY/,
  );
  await assert.rejects(
    asUser1(() =>
      createAppFromTemplate({
        templateSlug: "keyed",
        inputs: { API_KEY: "  " },
      }),
    ),
    /API_KEY/,
  );
});

test("an input's value becomes the App variable it names, a secret one as a secret", async () => {
  const app = await asUser1(() =>
    createAppFromTemplate({
      templateSlug: "keyed",
      inputs: { API_KEY: " sk-123 " },
    }),
  );
  const rows = await db
    .select({ key: envVars.key, type: envVars.type, value: envVars.valueEnc })
    .from(envVars)
    .where(eq(envVars.appId, app.id));
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.deepEqual(Object.keys(byKey).sort(), ["API_KEY", "MODEL"]);
  assert.equal(byKey.API_KEY.type, "secret");
  assert.equal(decryptSecret(byKey.API_KEY.value), "sk-123");
  assert.equal(byKey.MODEL.type, "plain");
});

test("createAppFromStore and the deprecated createAppFromTemplate each read their own slug", async () => {
  const identity = { userId: USER_1, teamId: TEAM_A };
  const ctx = await runWithIdentity(
    identity,
    async (): Promise<GraphQLContext> => ({
      viewer: await getCurrentUser(),
      teamId: await getActiveTeamId(),
      capabilities: await reachableCapabilities(),
      via: "cookie",
      identity,
    }),
  );
  for (const [field, input, slug] of [
    ["createAppFromStore", "CreateAppFromStoreInput", "storeAppSlug"],
    ["createAppFromTemplate", "CreateAppFromTemplateInput", "templateSlug"],
  ]) {
    const r = await runGraphql(
      `mutation ($input: ${input}!) { ${field}(input: $input) { name } }`,
      {
        input: {
          [slug]: "keyed",
          name: `via-${slug}`,
          inputs: [{ env: "API_KEY", value: "sk-1" }],
        },
      },
      ctx,
    );
    assert.equal(r.error, undefined, field);
    const data = r.data as Record<string, { name: string }>;
    assert.equal(data[field].name, `via-${slug}`);
  }
});
