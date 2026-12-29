import {
  createMcpHandler,
  DEFAULT_MAX_REQUEST_BODY_SIZE,
} from "@modelcontextprotocol/server";
import { capRequestBody } from "@/lib/http/body-cap";
import { TEAM_HEADER, TeamUnavailableError } from "@/lib/team-path";
import {
  authenticateToken,
  stampMcpUse,
  suspendedTeamOfToken,
} from "@/lib/data/tokens/authenticate";
import { runWithIdentity } from "@/lib/auth/request-context";
import { getCurrentUser } from "@/lib/auth/current-user";
import { getActiveTeamId, reachableCapabilities } from "@/lib/membership";
import { getMcpSettings } from "@/lib/data/mcp/settings";
import { listMcpTeams } from "@/lib/data/mcp/clients";
import { teamIsSuspended, type GraphQLContext } from "@/lib/graphql/context";
import { rateLimit } from "@/lib/security";
import { clientAddressKey } from "@/lib/http/client-address";
import {
  OAUTH_CORS_HEADERS,
  resourceMetadataUrl,
} from "@/lib/auth/oauth-metadata";
import { buildMcpServer, type McpPrincipal } from "@/lib/mcp/server";
import { brandName } from "@/lib/branding/current";
import { agentFromClientName, type McpAgentId } from "@/lib/mcp/agent-ids";
import { safeMessage, userFacingMessage } from "@/lib/graphql/mask-error";
import { translateError } from "@/lib/i18n/user-error";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RATE = { limit: 120, windowMs: 60_000 };

const FAILED_AUTH_RATE = { limit: 60, windowMs: 60_000 };

const handler = createMcpHandler((ctx) =>
  buildMcpServer(ctx.authInfo!.extra!.principal as McpPrincipal),
);

function unauthorized(message: string) {
  const metadata = resourceMetadataUrl();
  return Response.json(
    { error: message },
    {
      status: 401,
      headers: {
        ...OAUTH_CORS_HEADERS,
        "www-authenticate": metadata
          ? `Bearer realm="deplo", error="invalid_token", resource_metadata="${metadata}"`
          : 'Bearer realm="deplo", error="invalid_token"',
      },
    },
  );
}

// A database that does not answer is not a bad token: a 401 would make every client sign in again.
function broken(e: unknown): Response | null {
  return userFacingMessage(e) == null
    ? Response.json(
        { error: safeMessage(e) },
        { status: 500, headers: OAUTH_CORS_HEADERS },
      )
    : null;
}

async function refuse(request: Request, message: string): Promise<Response> {
  const limited = await rateLimit(
    `mcp-auth:${clientAddressKey(request.headers)}`,
    FAILED_AUTH_RATE,
  );
  if (!limited.ok)
    return Response.json(
      { error: "Too many failed attempts." },
      {
        status: 429,
        headers: {
          ...OAUTH_CORS_HEADERS,
          "retry-after": String(limited.retryAfterSec),
        },
      },
    );
  return unauthorized(message);
}

// The agent's own name from `initialize`, so a token made outside the wizard still gets its mark.
async function clientAgent(request: Request): Promise<McpAgentId | null> {
  try {
    const body: unknown = await request.clone().json();
    const init = (Array.isArray(body) ? body : [body]).find(
      (m) => m?.method === "initialize",
    );
    const name = init?.params?.clientInfo?.name;
    return typeof name === "string" ? agentFromClientName(name) : null;
  } catch {
    return null;
  }
}

// Every credential on this door acts under the MCP rules, so a fan-out across teams (find) skips the ones with MCP off.
async function authenticateMcp(raw: string, team?: string | null) {
  const identity = await authenticateToken(raw, team, { oauth: true });
  return identity?.token
    ? { ...identity, token: { ...identity.token, mcp: true } }
    : identity;
}

type McpTeams = Awaited<ReturnType<typeof listMcpTeams>>;

// A suspended or closing team drops out of a token's reach with its owner's rights, so the door says why in the panel's words.
const suspensionRefusal = () =>
  translateError(DEFAULT_LOCALE, "teams.suspended.readOnly");

function refusalFor(
  team: string,
  known: McpTeams,
  unknown = `This connection has no access to the team "${team}". Run list_teams to see the teams it can act in.`,
): string | null {
  const t = known.find((k) => k.id === team || k.slug === team);
  if (!t) return unknown;
  if (!t.mcpEnabled)
    return `The team "${t.name}" has turned off MCP access. An admin can switch it back on under Settings → General.`;
  if (!t.canConnect)
    return `You may not connect AI agents to the team "${t.name}". A team admin can grant the "Connect AI agents" permission.`;
  return null;
}

async function contextForTeam(
  raw: string,
  teams: McpTeams,
  team: string,
): Promise<GraphQLContext> {
  const match = teams.find((t) => t.id === team || t.slug === team);
  const refusal = new Error(
    `This connection has no access to the team "${team}". Run list_teams to see the teams it can act in.`,
  );
  if (!match)
    throw (await suspendedTeamOfToken(raw, team))
      ? new Error(suspensionRefusal())
      : refusal;

  const identity = await authenticateMcp(raw, match.id).catch((e) => {
    if (e instanceof TeamUnavailableError) return null;
    throw e;
  });
  if (!identity || identity.teamId !== match.id)
    throw new Error(refusalFor(match.id, teams) ?? refusal.message);

  return runWithIdentity(identity, async () => {
    // Re-read: the door checked the INITIAL team, so a team argument must not keep working where MCP was turned off since.
    const why = refusalFor(match.id, await listMcpTeams());
    if (why) throw new Error(why);
    const [viewer, teamId, capabilities] = await Promise.all([
      getCurrentUser(),
      getActiveTeamId(),
      reachableCapabilities(),
    ]);
    return {
      viewer,
      teamId,
      capabilities,
      teamSuspended: await teamIsSuspended(teamId),
      via: "token" as const,
      identity,
    };
  });
}

export async function POST(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  // Case-insensitive: matching "Bearer " exactly was a real bug on the deploy hook.
  const raw = /^bearer /i.test(header) ? header.slice(7).trim() : "";
  if (!raw)
    return refuse(
      request,
      `Authenticate first. A web AI client should follow the OAuth challenge on this response; a terminal agent sends an API token from ${brandName()} as \`Authorization: Bearer deplo_…\`, created under Settings → API tokens.`,
    );

  const hint = request.headers.get(TEAM_HEADER);
  let first;
  let shut: string | null = null;
  try {
    first = await authenticateMcp(raw, hint);
  } catch (e) {
    if (!(e instanceof TeamUnavailableError))
      return broken(e) ?? refuse(request, safeMessage(e));
    const why = (await suspendedTeamOfToken(raw, hint))
      ? suspensionRefusal()
      : e.message;
    // The MCP rules shut the named team before the route could say why: answer from a team still open.
    first = await authenticateMcp(raw).catch(() => null);
    if (!first)
      return Response.json(
        { error: why },
        { status: 403, headers: OAUTH_CORS_HEADERS },
      );
    shut = why;
  }
  if (!first)
    return (await suspendedTeamOfToken(raw))
      ? Response.json(
          { error: suspensionRefusal() },
          { status: 403, headers: OAUTH_CORS_HEADERS },
        )
      : refuse(request, "That API token is not valid.");
  const identity = first;

  type Prepared =
    | { blocked: string }
    | { limited: Awaited<ReturnType<typeof rateLimit>> }
    | { principal: McpPrincipal };
  let prepared: Prepared;
  try {
    prepared = await runWithIdentity(identity, async (): Promise<Prepared> => {
      let active = identity;
      const known = await listMcpTeams();
      const usable = known.filter((t) => t.mcpEnabled && t.canConnect);
      let why =
        shut === null
          ? refusalFor(active.teamId, known)
          : (refusalFor(hint!, known, shut) ?? shut);
      if (why && !hint && usable.length > 0) {
        const moved = await authenticateMcp(raw, usable[0].id);
        if (moved) {
          active = moved;
          why = null;
        }
      }
      if (why)
        return {
          blocked: usable.length
            ? `${why} This connection can act in: ${usable.map((t) => t.slug).join(", ")}.`
            : why,
        };

      const limited = await rateLimit(`mcp:${active.token!.id}`, RATE);
      if (!limited.ok) return { limited };

      const resolved = active;
      return runWithIdentity(resolved, async () => {
        const [viewer, teamId, capabilities, settings] = await Promise.all([
          getCurrentUser(),
          getActiveTeamId(),
          reachableCapabilities(),
          getMcpSettings(),
        ]);
        const principal: McpPrincipal = {
          gql: {
            viewer,
            teamId,
            capabilities,
            teamSuspended: await teamIsSuspended(teamId),
            via: "token",
            identity: resolved,
          },
          settings,
          capabilities: new Set(capabilities),
          instanceAdmin: resolved.token?.instanceAdmin === true,
          forTeam: (team) => contextForTeam(raw, known, team),
        };
        return { principal };
      });
    });
  } catch (e) {
    return broken(e) ?? unauthorized(safeMessage(e));
  }

  if ("blocked" in prepared)
    return Response.json(
      { error: prepared.blocked },
      { status: 403, headers: OAUTH_CORS_HEADERS },
    );
  if ("limited" in prepared)
    return Response.json(
      { error: "Too many requests." },
      {
        status: 429,
        headers: {
          ...OAUTH_CORS_HEADERS,
          "retry-after": String(prepared.limited.retryAfterSec ?? 60),
        },
      },
    );

  // clientAgent buffers the body ahead of the SDK's own cap, so the same cap goes first.
  const body = await capRequestBody(request, DEFAULT_MAX_REQUEST_BODY_SIZE);
  if (body instanceof Response) return body;

  void stampMcpUse(identity.token!.id, await clientAgent(body));

  return handler.fetch(body, {
    authInfo: {
      token: raw,
      clientId: identity.token!.id,
      scopes: [],
      extra: { principal: prepared.principal },
    },
  });
}

export async function GET() {
  return Response.json(
    {
      error: "Method not allowed",
      detail: `This is ${brandName()}'s MCP endpoint. Paste this URL into a web AI client and sign in when asked, or point a terminal agent at it over POST with \`Authorization: Bearer deplo_…\`.`,
      protocolVersion: "2026-07-28",
    },
    { status: 405, headers: { ...OAUTH_CORS_HEADERS, allow: "POST" } },
  );
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
}
