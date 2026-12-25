import "server-only";

import { getCurrentUser } from "@/lib/auth/current-user";
import {
  getActiveTeamId,
  reachableCapabilities,
  PasswordChangeRequiredError,
  TwoFactorRequiredError,
} from "@/lib/membership";
import { authenticateToken } from "@/lib/data/tokens/authenticate";
import {
  runWithIdentity,
  type RequestIdentity,
} from "@/lib/auth/request-context";
import { GraphQLError } from "graphql";
import { TEAM_HEADER, TeamUnavailableError } from "@/lib/team-path";
import type { Capability, PublicUser } from "@/lib/types/identity";
import { LOCALE_COOKIE, pickLocale, type Locale } from "@/lib/i18n/locales";
import { instanceDefaultLocale } from "@/lib/data/instance-settings/settings-store";
import { teamBounds } from "@/lib/data/team-lifecycle/bounds";

export interface GraphQLContext {
  viewer: PublicUser | null;
  teamId: string | null;
  capabilities: Capability[];
  via: "cookie" | "token" | "anonymous";
  identity: RequestIdentity | null;
  /** A panel session's language; absent is English, which scripts and AI clients read. */
  locale?: Locale;
  /** DEP-279: the active team is suspended, so a refused mutation says so. */
  teamSuspended?: boolean;
}

export async function buildContext(request: Request): Promise<GraphQLContext> {
  const auth = request.headers.get("authorization");
  const bearer = auth?.toLowerCase().startsWith("bearer ")
    ? auth.slice(7).trim()
    : null;

  if (bearer) {
    const identity = await authenticateToken(
      bearer,
      request.headers.get(TEAM_HEADER),
    ).catch(forbidden);
    if (!identity) {
      return {
        viewer: null,
        teamId: null,
        capabilities: [],
        via: "token",
        identity: null,
      };
    }
    return runWithIdentity(identity, async () => {
      const viewer = await getCurrentUser();
      const teamId = await getActiveTeamId();
      const capabilities = await reachableCapabilities();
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

  const viewer = await getCurrentUser();
  let teamId: string | null = null;
  let capabilities: Capability[] = [];
  try {
    teamId = await getActiveTeamId();
    capabilities = await reachableCapabilities();
  } catch (e) {
    if (
      !(e instanceof TwoFactorRequiredError) &&
      !(e instanceof PasswordChangeRequiredError)
    )
      forbidden(e);
    teamId = null;
    capabilities = [];
  }
  return {
    viewer,
    teamId,
    capabilities,
    teamSuspended: await teamIsSuspended(teamId),
    via: viewer ? "cookie" : "anonymous",
    identity: null,
    locale: pickLocale({
      user: viewer?.locale,
      cookie: cookieValue(request, LOCALE_COOKIE),
      acceptLanguage: request.headers.get("accept-language"),
      instanceDefault: await instanceDefaultLocale().catch(() => null),
    }),
  };
}

function cookieValue(request: Request, name: string): string | null {
  for (const part of request.headers.get("cookie")?.split(";") ?? []) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

// A GraphQLError leaves yoga as it is: a raw error is masked and logged, and Next's patched inspect crashed that log (c42: a 500).
function forbidden(e: unknown): never {
  if (e instanceof TeamUnavailableError)
    throw new GraphQLError(e.message, {
      extensions: { code: "FORBIDDEN", http: { status: 403 } },
    });
  throw e;
}

export async function teamIsSuspended(teamId: string | null): Promise<boolean> {
  return teamId ? (await teamBounds(teamId)).suspended : false;
}
