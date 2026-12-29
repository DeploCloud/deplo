import {
  CLIENT_CAPABILITIES_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "@/app/api/mcp/route";
import { runWithIdentity } from "../auth/request-context";
import { TEAM_A, TEAM_B, USER_1 } from "../data/identity-test-helpers";
import { createToken } from "../data/tokens/mint";
import { buildContext } from "../graphql/context";
import {
  connect,
  mcp,
  mintToken,
  pg,
  RESOURCE,
  toolJson,
  setUpMcpRoute,
} from "./route-test-helpers";

setUpMcpRoute();

test("X-Deplo-Team cannot move an OAuth connection to a team it was not granted", async () => {
  const conn = await connect(["view"]);
  const res = await mcp(conn.accessToken, { team: "beta" });
  assert.equal(res.status, 403);
  assert.match(String(res.body.error), /cannot act in team "beta"/);
  assert.ok(
    !JSON.stringify(res.body).includes(TEAM_A),
    "it answered in team A instead",
  );
});

test("list_teams names every team, and says why one is off limits", async () => {
  const conn = await connect(["view"], [TEAM_A, TEAM_B]);
  await pg.query(`update teams set mcp_enabled = false where id = $1`, [
    TEAM_B,
  ]);
  const res = await mcp(conn.accessToken, { tool: "list_teams" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const teams = toolJson(res.body).mcpTeams as {
    id: string;
    mcpEnabled: boolean;
    canConnect: boolean;
  }[];
  assert.deepEqual(
    teams.map((t) => [t.id, t.mcpEnabled, t.canConnect]).sort(),
    [
      [TEAM_A, true, true],
      [TEAM_B, false, true],
    ],
  );
});

test("the team argument is advertised on every tool, even with one team in reach", async () => {
  const conn = await connect(["view"], [TEAM_A]);
  const res = await POST(
    new Request(RESOURCE, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/list",
        authorization: `Bearer ${conn.accessToken}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {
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
  const body = JSON.parse(payload) as {
    result: { tools: { name: string; inputSchema: { properties?: object } }[] };
  };
  const whoami = body.result.tools.find((t) => t.name === "whoami");
  assert.ok(whoami, "whoami missing");
  assert.ok(
    "team" in (whoami.inputSchema.properties ?? {}),
    "the team argument is not advertised",
  );
  assert.ok(
    body.result.tools.some((t) => t.name === "list_teams"),
    "list_teams missing",
  );
});

test("a team where the owner may not connect agents refuses, and names the permission", async () => {
  const conn = await connect(["view"], [TEAM_A, TEAM_B]);
  await pg.query(
    `delete from membership_capabilities where membership_id = 'mem_user_1_b' and capability = 'manage_mcp'`,
  );
  const there = await mcp(conn.accessToken, { toolArgs: { team: "beta" } });
  const body = JSON.stringify(there.body);
  assert.match(body, /Connect AI agents/, body);
  assert.ok(
    !body.includes(`"id":"${TEAM_B}"`),
    "it answered about the team anyway",
  );
});

test("losing manage_mcp in the default team lands the connection in a usable one", async () => {
  const conn = await connect(["view"], [TEAM_A, TEAM_B]);
  await pg.query(
    `delete from membership_capabilities where membership_id = 'mem_user_1' and capability = 'manage_mcp'`,
  );
  const res = await mcp(conn.accessToken);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(toolJson(res.body).viewerTeam?.id, TEAM_B);
  const asked = await mcp(conn.accessToken, { team: "alpha" });
  assert.equal(asked.status, 403);
  assert.match(String(asked.body.error), /Connect AI agents/);
  assert.match(String(asked.body.error), /can act in: beta/);
});

test("losing manage_mcp everywhere refuses the door outright", async () => {
  const { raw } = await mintToken(["view"]);
  await pg.query(
    `delete from membership_capabilities where capability = 'manage_mcp'`,
  );
  const res = await mcp(raw);
  assert.equal(res.status, 403);
  assert.match(String(res.body.error), /Connect AI agents/);
  const ctx = await buildContext(
    new Request("https://deplo.test/api/graphql", {
      headers: { authorization: `Bearer ${raw}` },
    }),
  );
  assert.equal(ctx.teamId, TEAM_A);
});

test("a suspended team is refused at the door with the suspension's sentence, and nothing is read", async () => {
  const { raw } = await mintToken(["view"]);
  await pg.query(`update teams set suspended_at = now() where id = $1`, [
    TEAM_A,
  ]);
  const res = await mcp(raw);
  assert.equal(res.status, 403);
  const error = String(res.body.error);
  assert.match(
    error,
    /This team is suspended, so nothing in it can be changed/,
  );
  assert.doesNotMatch(error, /Connect AI agents/);
  assert.ok(!res.body.result, "a tool answered in a suspended team");
});

test("naming a suspended team, by argument or header, gets the same refusal", async () => {
  const conn = await connect(["view"], [TEAM_A, TEAM_B]);
  await pg.query(`update teams set suspended_at = now() where id = $1`, [
    TEAM_B,
  ]);
  const viaArg = await mcp(conn.accessToken, { toolArgs: { team: "beta" } });
  const body = JSON.stringify(viaArg.body);
  assert.match(body, /This team is suspended/, body);
  assert.ok(!body.includes(`"id":"${TEAM_B}"`), "it answered about the team");
  const viaHeader = await mcp(conn.accessToken, { team: "beta" });
  assert.equal(viaHeader.status, 403);
  assert.match(String(viaHeader.body.error), /This team is suspended/);
  const home = await mcp(conn.accessToken);
  assert.equal(toolJson(home.body).viewerTeam?.id, TEAM_A);
});

test("a closing team gets the same refusal", async () => {
  const conn = await connect(["view"], [TEAM_A, TEAM_B]);
  await pg.query(
    `update teams set suspended_at = now(), terminate_after = now() + interval '7 days' where id = $1`,
    [TEAM_B],
  );
  const viaArg = await mcp(conn.accessToken, { toolArgs: { team: "beta" } });
  const body = JSON.stringify(viaArg.body);
  assert.match(body, /This team is suspended/, body);
  assert.ok(!body.includes(`"id":"${TEAM_B}"`), "it answered about the team");
});

test("losing manage_tokens narrows the connection to the teams that still allow it", async () => {
  const conn = await connect(["view"], [TEAM_A, TEAM_B]);
  await pg.query(
    `delete from membership_capabilities where membership_id = 'mem_user_1' and capability = 'manage_tokens'`,
  );
  const viaHeader = await mcp(conn.accessToken, { team: "alpha" });
  assert.equal(viaHeader.status, 403, JSON.stringify(viaHeader.body));
  assert.match(String(viaHeader.body.error), /cannot act in team "alpha"/);
  const unnamed = await mcp(conn.accessToken);
  assert.equal(toolJson(unnamed.body).viewerTeam?.id, TEAM_B);
  const viaArg = await mcp(conn.accessToken, { toolArgs: { team: "alpha" } });
  assert.match(JSON.stringify(viaArg.body), /no access to the team/i);
  const teams = toolJson(
    (await mcp(conn.accessToken, { tool: "list_teams" })).body,
  ).mcpTeams as { id: string }[];
  assert.deepEqual(
    teams.map((t) => t.id),
    [TEAM_B],
  );
});

test("a tool works in another GRANTED team when the call names it", async () => {
  const conn = await connect(["view"], [TEAM_A, TEAM_B]);
  const here = await mcp(conn.accessToken);
  assert.equal(toolJson(here.body).viewerTeam?.id, TEAM_A);

  const there = await mcp(conn.accessToken, { toolArgs: { team: "beta" } });
  assert.equal(there.status, 200, JSON.stringify(there.body));
  assert.equal(toolJson(there.body).viewerTeam?.id, TEAM_B);
});

test("a team the connection was NOT granted is refused, never swapped", async () => {
  const conn = await connect(["view"], [TEAM_A]);
  const res = await mcp(conn.accessToken, { toolArgs: { team: "beta" } });
  const body = JSON.stringify(res.body);
  assert.match(body, /no access to the team/i, body);
  assert.ok(!body.includes(TEAM_B), "it answered about the other team anyway");
});

test("X-Deplo-Team naming a team the user is not in is a 403, never another team", async () => {
  const { raw } = await runWithIdentity(
    { userId: USER_1, teamId: TEAM_A },
    () => createToken({ name: "lab", capabilities: ["view"] }),
  );
  const res = await mcp(raw, { team: "team_elsewhere" });
  assert.equal(res.status, 403);
  assert.match(String(res.body.error), /not a member of team "team_elsewhere"/);
});

test("a deplo_ token still honours X-Deplo-Team", async () => {
  const { raw } = await runWithIdentity(
    { userId: USER_1, teamId: TEAM_A },
    () => createToken({ name: "both", capabilities: ["view"] }),
  );
  const res = await mcp(raw, { team: "beta" });
  assert.equal(res.status, 200);
  assert.ok(
    JSON.stringify(res.body).includes(TEAM_B),
    JSON.stringify(res.body),
  );
});
