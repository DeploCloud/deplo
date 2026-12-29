import { type NextRequest } from "next/server";
import { getCurrentUser, whileSignedIn } from "@/lib/auth/current-user";
import { isCrossSite, crossSiteRefused } from "@/lib/http/same-origin";
import { resolveDatabaseLogsTarget } from "@/lib/data/databases/console";
import { inTeamOf } from "@/lib/data/teams/resource-team";
import { memberHoldsTeamWide, requireActiveTeamId } from "@/lib/membership";
import * as logs from "@/lib/logs/session";
import { sessionEventStream } from "@/lib/attach/event-stream";
import { SessionLimitError } from "@/lib/attach/live-session-guard";
import { connectAgent } from "@/lib/infra/agent-client/connect";
import { parseLogWindow } from "@/lib/logs/window";
import { logMaxDays } from "@/lib/data/instance-settings/settings-store";
import { userFacingMessage } from "@/lib/graphql/mask-error";
import { errorResponse, withRequestLocale } from "@/lib/i18n/request";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = withRequestLocale(async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/databases/[id]/logs">,
) {
  if (isCrossSite(request)) return crossSiteRefused();
  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: databaseId } = await ctx.params;
  return inTeamOf("database", databaseId, () =>
    followLogs(request, databaseId, user.id),
  );
});

async function followLogs(
  request: NextRequest,
  databaseId: string,
  userId: string,
): Promise<Response> {
  const target = request.nextUrl.searchParams.get("container") ?? undefined;
  const rawTail = request.nextUrl.searchParams.get("tail");
  const parsedTail = rawTail !== null ? Number(rawTail) : NaN;
  const tail = Number.isFinite(parsedTail)
    ? Math.min(Math.max(Math.trunc(parsedTail), 0), 5000)
    : 500;
  const window = parseLogWindow(
    request.nextUrl.searchParams,
    await logMaxDays(),
  );

  const resolved = await resolveDatabaseLogsTarget(databaseId, target);
  if (!resolved.ok) {
    const status =
      resolved.reason === "not-found"
        ? 404
        : resolved.reason === "forbidden"
          ? 403
          : resolved.reason === "unreachable"
            ? 503
            : 409;
    return Response.json({ error: resolved.reason }, { status });
  }

  const teamId = await requireActiveTeamId();
  const authorize = await whileSignedIn(userId, () =>
    memberHoldsTeamWide(userId, teamId, "view_logs"),
  );
  let session;
  try {
    const conn = await connectAgent(resolved.serverId);
    const handle = conn.followLogs(
      databaseId,
      resolved.instance.name,
      tail,
      window,
    );
    session = logs.open(
      { appId: databaseId, teamId, userId, authorize },
      resolved.instance.name,
      handle,
      () => conn.close(),
    );
  } catch (e) {
    return Response.json(
      { error: userFacingMessage(e) ?? "unreachable" },
      { status: e instanceof SessionLimitError ? 429 : 503 },
    );
  }
  return sessionEventStream(request, session, logs.subscribe);
}

export const DELETE = withRequestLocale(async function DELETE(
  request: NextRequest,
  ctx: RouteContext<"/api/databases/[id]/logs">,
) {
  if (isCrossSite(request)) return crossSiteRefused();
  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: databaseId } = await ctx.params;
  const sessionId = request.nextUrl.searchParams.get("sessionId") ?? "";
  const session = sessionId ? logs.get(sessionId, databaseId) : undefined;
  if (session && session.userId === user.id) logs.destroy(sessionId);
  return Response.json({ ok: true });
});
