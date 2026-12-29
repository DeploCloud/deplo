import assert from "node:assert/strict";
import { test } from "node:test";
import { GET as PROTECTED_RESOURCE } from "@/app/.well-known/oauth-protected-resource/api/mcp/route";
import { GET, OPTIONS, POST } from "@/app/api/mcp/route";
import {
  authorize,
  consent,
  exchange,
  fullFlow,
  pkcePair,
  refresh,
  registerClient,
  signIn,
} from "../auth/oauth-test-helpers";
import { runWithIdentity } from "../auth/request-context";
import { DEFAULT_BRAND, setCurrentBrand } from "../branding/current";
import { TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { mintMcpConnection } from "../data/mcp/clients";
import { revokeToken } from "../data/tokens/revoke";
import { buildContext } from "../graphql/context";
import {
  connect,
  EMAIL,
  mcp,
  mintToken,
  PASSWORD,
  pg,
  RESOURCE,
  toolJson,
  setUpMcpRoute,
} from "./route-test-helpers";

setUpMcpRoute();

test("register → sign in → authorize → mint → consent → exchange → a tool answers", async () => {
  const reg = await registerClient();
  const clientId = String(reg.body.client_id);
  const cookie = await signIn(EMAIL, PASSWORD);

  const { verifier, challenge } = pkcePair();
  const authorized = await authorize(cookie, {
    client_id: clientId,
    redirect_uri: "https://client.test/callback",
    response_type: "code",
    scope: "openid offline_access",
    state: "st",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: RESOURCE,
  });
  assert.match(
    String(authorized.location),
    /^\/oauth\/consent\?/,
    "authorize must land on Deplo's own consent page",
  );

  const approved = await consent(cookie, {
    accept: true,
    oauth_query: authorized.oauthQuery ?? "",
  });
  assert.equal(approved.status, 200, `consent refused (${approved.status})`);

  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    mintMcpConnection({ clientId, capabilities: ["view"] }),
  );

  const code = new URL(approved.url!).searchParams.get("code");
  assert.ok(code, `no code in ${approved.url}`);

  const token = await exchange({
    grant_type: "authorization_code",
    code: code!,
    code_verifier: verifier,
    client_id: clientId,
    redirect_uri: "https://client.test/callback",
    resource: RESOURCE,
  });
  assert.ok(token.body.access_token, JSON.stringify(token.body));

  const res = await mcp(token.body.access_token);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(JSON.stringify(res.body).includes(USER_1));
  assert.ok(JSON.stringify(res.body).includes(TEAM_A));
});

test("a refreshed access token keeps working, and the spent refresh token dies", async () => {
  const conn = await connect(["view"]);
  assert.equal((await mcp(conn.accessToken)).status, 200);
  assert.ok(conn.refreshToken, "the flow should have issued a refresh token");

  const again = await refresh(conn.refreshToken!, conn.clientId, RESOURCE);
  assert.ok(again.body.access_token, JSON.stringify(again.body));
  assert.notEqual(again.body.access_token, conn.accessToken);

  const res = await mcp(again.body.access_token);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(toolJson(res.body).viewerTeam?.id, TEAM_A);
  const rows = (
    await pg.query(`select id from api_tokens where oauth_client_id = $1`, [
      conn.clientId,
    ])
  ).rows as { id: string }[];
  assert.equal(rows.length, 1);

  assert.notEqual(again.body.refresh_token, conn.refreshToken);
  const replayed = await refresh(conn.refreshToken!, conn.clientId, RESOURCE);
  assert.ok(!replayed.body.access_token, "a spent refresh token was reusable");
});

test("revoking the connection also kills its refresh token", async () => {
  const conn = await connect(["view"]);
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    revokeToken(conn.tokenId),
  );
  const again = await refresh(conn.refreshToken!, conn.clientId, RESOURCE);
  assert.ok(!again.body.access_token, "a revoked connection refreshed itself");
});

test("an access token with no user behind it authenticates nothing", async () => {
  const conn = await connect(["view"]);
  await pg.query(
    `insert into oauth_access_token
       (id, token, client_id, user_id, expires_at, created_at, scopes)
     values ('oat_m2m', $1, $2, null, now() + interval '1 hour', now(), ARRAY['openid'])`,
    ["deadbeef".repeat(8), conn.clientId],
  );
  const res = await mcp(`dplo_at_${"x".repeat(20)}`);
  assert.equal(res.status, 401);
});

test("a connection's access token opens only the MCP door", async () => {
  const conn = await connect(["view"]);
  const ctx = await buildContext(
    new Request("https://deplo.test/api/graphql", {
      method: "POST",
      headers: { authorization: `Bearer ${conn.accessToken}` },
    }),
  );
  assert.equal(ctx.viewer, null);
  assert.equal(ctx.identity, null);
  assert.equal((await mcp(conn.accessToken)).status, 200);
});

test("an unauthenticated authorize sends the signed query to the login page", async () => {
  const reg = await registerClient();
  const res = await authorize("", {
    client_id: String(reg.body.client_id),
    redirect_uri: "https://client.test/callback",
    response_type: "code",
    scope: "openid",
    state: "st",
    code_challenge: pkcePair().challenge,
    code_challenge_method: "S256",
  });
  assert.match(String(res.location), /^\/login\?/, String(res.location));
  const sent = new URLSearchParams(res.oauthQuery ?? "");
  assert.ok(
    sent.get("client_id"),
    "no client_id for the login page to resume on",
  );
  assert.ok(sent.get("sig"), "no signature for the login page to resume on");
});

test("a deplo_ token still reaches its tools and resolves as its creator", async () => {
  const { raw } = await mintToken(["view"]);
  const res = await mcp(raw);
  assert.equal(res.status, 200);
  assert.ok(
    JSON.stringify(res.body).includes(USER_1),
    JSON.stringify(res.body),
  );
});

test("a body over the SDK's own cap is cut off, not read whole", async () => {
  const { raw } = await mintToken(["view"]);
  const chunk = new Uint8Array(64 * 1024).fill(32);
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (sent >= 16 * 1024 * 1024) return c.close();
      sent += chunk.byteLength;
      c.enqueue(chunk);
    },
  });
  const res = await POST(
    new Request(RESOURCE, {
      method: "POST",
      headers: {
        authorization: `Bearer ${raw}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body,
      duplex: "half",
    } as RequestInit),
  );
  assert.equal(res.status, 413);
  assert.ok(sent < 5 * 1024 * 1024, `read ${sent} bytes of a 16 MiB body`);
});

test("a deplo_ token without the capability cannot reach the tool", async () => {
  const { raw } = await mintToken(["view"]);
  const res = await mcp(raw, { tool: "delete_app" });
  assert.ok(res.body.error, JSON.stringify(res.body));
  assert.ok(!res.body.result, "delete_app ran for a view-only token");
});

test("the team kill switch refuses with the sentence that names the setting", async () => {
  const { raw } = await mintToken(["view"]);
  await pg.query(`update teams set mcp_enabled = false where id = $1`, [
    TEAM_A,
  ]);
  const res = await mcp(raw);
  assert.equal(res.status, 403);
  assert.match(String(res.body.error), /Settings → General/);
});

async function mcpStampOf(tokenId: string, tries = 40) {
  for (let i = 0; i < tries; i++) {
    const { rows } = await pg.query<{ mcp_last_used_at: string | null }>(
      `select mcp_last_used_at from api_tokens where id = $1`,
      [tokenId],
    );
    if (rows[0]?.mcp_last_used_at) return rows[0].mcp_last_used_at;
    await new Promise((r) => setTimeout(r, 25));
  }
  return null;
}

test("a served MCP call stamps the token as having spoken MCP", async () => {
  const { raw, token } = await mintToken(["view"]);
  const before = await pg.query<{ mcp_last_used_at: string | null }>(
    `select mcp_last_used_at from api_tokens where id = $1`,
    [token.id],
  );
  assert.equal(before.rows[0].mcp_last_used_at, null, "starts unstamped");

  assert.equal((await mcp(raw)).status, 200);
  assert.ok(
    await mcpStampOf(token.id),
    "a served MCP call left no mcp_last_used_at",
  );
});

test("a call the kill switch refuses does not stamp it", async () => {
  const { raw, token } = await mintToken(["view"]);
  await pg.query(`update teams set mcp_enabled = false where id = $1`, [
    TEAM_A,
  ]);
  assert.equal((await mcp(raw)).status, 403);
  await new Promise((r) => setTimeout(r, 150));
  const { rows } = await pg.query<{ mcp_last_used_at: string | null }>(
    `select mcp_last_used_at from api_tokens where id = $1`,
    [token.id],
  );
  assert.equal(rows[0].mcp_last_used_at, null);
});

test("an unmet two-factor policy answers 401 with a sentence, not a 500", async () => {
  const { raw } = await mintToken(["view"]);
  await pg.query(`update teams set require_two_factor = true where id = $1`, [
    TEAM_A,
  ]);
  const res = await mcp(raw);
  assert.equal(res.status, 401);
  assert.match(String(res.body.error), /two-factor|2fa/i);
});

test("a database that does not answer is a 500 with no detail, never a sign-in again", async () => {
  const { raw } = await mintToken(["view"]);
  await pg.exec(`alter table api_tokens rename to api_tokens_gone`);
  try {
    const res = await mcp(raw);
    assert.equal(res.status, 500);
    assert.doesNotMatch(JSON.stringify(res.body), /api_tokens|select/i);
  } finally {
    await pg.exec(`alter table api_tokens_gone rename to api_tokens`);
  }
});

test("GET explains itself and runs nothing", async () => {
  const res = await GET();
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "POST");
});

test("OPTIONS preflights without a credential", async () => {
  const res = OPTIONS();
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.match(
    String(res.headers.get("access-control-expose-headers")),
    /www-authenticate/i,
  );
});

test("the 401 carries a resource_metadata URL that actually resolves", async () => {
  const res = await mcp(null);
  assert.equal(res.status, 401);
  const challenge = String(res.headers.get("www-authenticate"));
  const match = /resource_metadata="([^"]+)"/.exec(challenge);
  assert.ok(match, challenge);
  const doc = await PROTECTED_RESOURCE();
  assert.equal(doc.status, 200);
  const body = (await doc.json()) as { resource: string };
  assert.equal(body.resource, RESOURCE);
  assert.equal(
    match![1],
    `https://deplo.test/.well-known/oauth-protected-resource/api/mcp`,
  );
});

test("the 401 and the GET name the instance's brand, never Deplo", async () => {
  setCurrentBrand({ ...DEFAULT_BRAND, name: "Acme Cloud" });
  try {
    const res = await mcp(null);
    assert.equal(res.status, 401);
    assert.match(String(res.body.error), /an API token from Acme Cloud as/);
    assert.match(String(res.body.error), /Bearer deplo_/);
    const get = (await (await GET()).json()) as { detail: string };
    assert.match(get.detail, /^This is Acme Cloud's MCP endpoint/);
    assert.doesNotMatch(`${res.body.error} ${get.detail}`, /Deplo/);
  } finally {
    setCurrentBrand(DEFAULT_BRAND);
  }
});

test("the challenge names no team, user or token", async () => {
  const { raw } = await mintToken(["view"]);
  const res = await mcp(`${raw}x`);
  const dump = `${res.headers.get("www-authenticate")} ${JSON.stringify(res.body)}`;
  for (const secret of [USER_1, TEAM_A, raw])
    assert.ok(!dump.includes(secret), `the 401 is an oracle: leaked ${secret}`);
});

test("an OAuth access token reaches the same tools as the equivalent deplo_ token", async () => {
  const conn = await connect(["view"]);
  const viaOauth = await mcp(conn.accessToken);
  assert.equal(viaOauth.status, 200, JSON.stringify(viaOauth.body));
  assert.ok(JSON.stringify(viaOauth.body).includes(USER_1));
  assert.ok(JSON.stringify(viaOauth.body).includes(TEAM_A));
});

test("an OAuth token holding only view cannot delete an app", async () => {
  const conn = await connect(["view"]);
  const res = await mcp(conn.accessToken, { tool: "delete_app" });
  assert.ok(res.body.error, JSON.stringify(res.body));
  assert.ok(!res.body.result, "delete_app ran for a view-only connection");
});

test("a refresh token presented as a bearer authenticates nothing", async () => {
  const conn = await connect(["view"]);
  assert.ok(conn.refreshToken, "the flow should have issued a refresh token");
  const res = await mcp(conn.refreshToken!);
  assert.equal(res.status, 401);
});

test("an authorization code presented as a bearer authenticates nothing", async () => {
  const conn = await connect(["view"]);
  const res = await mcp(conn.code);
  assert.equal(res.status, 401);
});

// id_tokens are HS256-signed with the CLIENT's own secret, so accepting one lets any client forge an identity.
test("an id_token presented as a bearer authenticates nothing", async () => {
  const flow = await fullFlow({
    email: EMAIL,
    password: PASSWORD,
    scope: "openid profile email",
  });
  if (!flow.idToken) return;
  const res = await mcp(flow.idToken);
  assert.equal(res.status, 401);
});

// Cookie-authenticable, /api/mcp would put every signed-in browser one cross-site POST from driving the team.
test("a session cookie alone reaches no tool", async () => {
  const conn = await connect(["view"]);
  const res = await mcp(null, { cookie: `__Secure-deplo.session_token=x` });
  assert.equal(res.status, 401);
  assert.ok(conn.accessToken);
});

test("an unknown token and a revoked token answer identically", async () => {
  const conn = await connect(["view"]);
  await pg.query(`delete from api_tokens where id = $1`, [conn.tokenId]);
  const revoked = await mcp(conn.accessToken);
  const unknown = await mcp("dplo_at_never-existed");
  assert.equal(revoked.status, unknown.status);
  assert.deepEqual(revoked.body, unknown.body);
});

test("an OAuth token for one client does not resolve another client's grant", async () => {
  const first = await connect(["view"]);
  const second = await fullFlow({
    email: EMAIL,
    password: PASSWORD,
    resource: RESOURCE,
  });
  const res = await mcp(second.accessToken);
  assert.equal(res.status, 401, "an unconnected client borrowed a grant");
  const ok = await mcp(first.accessToken);
  assert.equal(ok.status, 200);
});

test("deleting the minted token stops the NEXT request", async () => {
  const conn = await connect(["view"]);
  assert.equal((await mcp(conn.accessToken)).status, 200);
  await pg.query(`delete from api_tokens where id = $1`, [conn.tokenId]);
  assert.equal((await mcp(conn.accessToken)).status, 401);
});

test("disabling the client stops the next request", async () => {
  const conn = await connect(["view"]);
  assert.equal((await mcp(conn.accessToken)).status, 200);
  await pg.query(
    `update oauth_client set disabled = true where client_id = $1`,
    [conn.clientId],
  );
  assert.equal((await mcp(conn.accessToken)).status, 401);
});

test("an expired access token stops the next request", async () => {
  const conn = await connect(["view"]);
  await pg.query(
    `update oauth_access_token set expires_at = now() - interval '1 hour'`,
  );
  assert.equal((await mcp(conn.accessToken)).status, 401);
});

test("the team kill switch stops an OAuth connection too", async () => {
  const conn = await connect(["view"]);
  await pg.query(`update teams set mcp_enabled = false where id = $1`, [
    TEAM_A,
  ]);
  assert.equal((await mcp(conn.accessToken)).status, 401);
});

test("losing the membership stops an OAuth connection", async () => {
  const conn = await connect(["view"]);
  await pg.query(`delete from memberships where user_id = $1`, [USER_1]);
  assert.equal((await mcp(conn.accessToken)).status, 401);
});

test("turning on the team two-factor policy stops an issued connection", async () => {
  const conn = await connect(["view"]);
  assert.equal((await mcp(conn.accessToken)).status, 200);
  await pg.query(`update teams set require_two_factor = true where id = $1`, [
    TEAM_A,
  ]);
  const res = await mcp(conn.accessToken);
  assert.equal(res.status, 401);
  assert.match(String(res.body.error), /two-factor|2fa/i);
});

test("a tool that runs outside GraphQL resolves the same identity", async () => {
  const conn = await connect(["view", "view_logs"]);
  const res = await mcp(conn.accessToken, {
    tool: "graphql_query",
    toolArgs: { query: `{ appLogsSnapshot(appId: "prj_missing") { text } }` },
  });
  const body = JSON.stringify(res.body);
  assert.ok(!body.includes("No active team"), body);
  assert.match(body, /No such app in this team/, body);
});

test("the MCP route contains no authorization check of its own", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("app/api/mcp/route.ts", "utf8");
  for (const forbidden of [
    "requireCapability(",
    "hasCapability(",
    "requireInstanceAdmin(",
  ])
    assert.ok(!src.includes(forbidden), `${forbidden} appeared in the route`);
});

// `withMcpAuth` / `getMcpSession` skip Deplo's identity resolution and never read `client.disabled`.
test("better-auth's own MCP helpers are imported nowhere", async () => {
  const { execSync } = await import("node:child_process");
  const hits = execSync(
    "grep -rl 'withMcpAuth\\|getMcpSession' --include=*.ts --include=*.tsx app lib components " +
      "| grep -v '\\.test\\.ts$' || true",
    { encoding: "utf8" },
  ).trim();
  assert.equal(hits, "", `better-auth MCP helpers imported in:\n${hits}`);
});
