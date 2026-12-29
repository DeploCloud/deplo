process.env.DEPLO_PUBLIC_URL = "https://deplo.test";

import type { PGlite } from "@electric-sql/pglite";
import {
  CLIENT_CAPABILITIES_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import assert from "node:assert/strict";
import { after, before, beforeEach } from "node:test";
import { POST } from "@/app/api/mcp/route";
import { resetAuth } from "../auth/better-auth";
import { fullFlow } from "../auth/oauth-test-helpers";
import { runWithIdentity } from "../auth/request-context";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../data/identity-test-helpers";
import { createToken } from "../data/tokens/mint";
import { __resetTestDb, __setTestDb } from "../db/client";
import { makeTestDb, type TestDb } from "../db/test-harness";
import type { Capability } from "../types/identity";

let db: TestDb;
export let pg: PGlite;

export const EMAIL = `${USER_1}@example.io`;
export const PASSWORD = "password1";
export const RESOURCE = "https://deplo.test/api/mcp";

const TRUNCATE = `truncate table
  oauth_access_token, oauth_refresh_token, oauth_consent, oauth_client,
  verification, session, account, api_tokens, membership_capabilities,
  memberships, users, teams, rate_limits
  restart identity cascade;`;

export async function mcp(
  bearer: string | null,
  opts: {
    team?: string;
    tool?: string;
    cookie?: string;
    toolArgs?: Record<string, unknown>;
  } = {},
): Promise<{
  status: number;
  headers: Headers;
  body: Record<string, unknown>;
}> {
  const tool = opts.tool ?? "whoami";
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2026-07-28",
    "mcp-method": "tools/call",
    "mcp-name": tool,
  };
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  if (opts.team) headers["x-deplo-team"] = opts.team;
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await POST(
    new Request(RESOURCE, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: tool,
          arguments: opts.toolArgs ?? {},
          _meta: {
            [PROTOCOL_VERSION_META_KEY]: "2026-07-28",
            [CLIENT_CAPABILITIES_META_KEY]: {},
          },
        },
      }),
    }),
  );
  const text = await res.text();
  const payload = text.startsWith("data:")
    ? text.slice(text.indexOf("data:") + 5).split("\n")[0]
    : text;
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(payload) as Record<string, unknown>;
  } catch {
    body = { raw: text };
  }
  return { status: res.status, headers: res.headers, body };
}

export function toolJson(body: Record<string, unknown>): {
  viewerTeam?: { id?: string };
  [k: string]: unknown;
} {
  const text = (
    body as { result?: { content?: { type: string; text?: string }[] } }
  ).result?.content?.find((c) => c.type === "text")?.text;
  assert.ok(text, `no text content in ${JSON.stringify(body)}`);
  return JSON.parse(text!) as { viewerTeam?: { id?: string } };
}

export function mintToken(capabilities: Capability[]) {
  return runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    createToken({ name: "agent", capabilities, teamIds: [TEAM_A] }),
  );
}

export async function connect(
  capabilities: Capability[] = ["view"],
  teamIds: string[] = [TEAM_A],
) {
  const flow = await fullFlow({
    email: EMAIL,
    password: PASSWORD,
    resource: RESOURCE,
  });
  const { token } = await runWithIdentity(
    { userId: USER_1, teamId: TEAM_A },
    () => createToken({ name: "Test AI client", capabilities, teamIds }),
  );
  await pg.query(`update api_tokens set oauth_client_id = $1 where id = $2`, [
    flow.clientId,
    token.id,
  ]);
  return { ...flow, tokenId: token.id };
}

export function setUpMcpRoute(): void {
  before(async () => {
    // Again per file: a worker loads this module once and puts the environment back after each file.
    process.env.DEPLO_PUBLIC_URL = "https://deplo.test";
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    resetAuth();
  });

  after(async () => {
    __resetTestDb();
    resetAuth();
    await pg.close();
  });

  beforeEach(async () => {
    await pg.exec(TRUNCATE);
    await seedIdentity(db);
    // USER_1 owns BOTH teams: without a second membership these tests would pass for the wrong reason.
    await pg.query(
      `insert into memberships (id, user_id, team_id, role, created_at)
     values ('mem_user_1_b', $1, $2, 'owner', '2026-01-01T00:00:00.000Z')`,
      [USER_1, TEAM_B],
    );
    await pg.query(
      `insert into membership_capabilities (membership_id, capability)
     select 'mem_user_1_b', capability from membership_capabilities
     where membership_id = 'mem_user_1'`,
    );
  });
}
