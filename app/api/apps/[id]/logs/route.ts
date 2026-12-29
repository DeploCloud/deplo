import { type NextRequest } from "next/server";
import { getCurrentUser, whileSignedIn } from "@/lib/auth/current-user";
import { resolveLogsTarget } from "@/lib/data/console";
import { memberHoldsAppCapability } from "@/lib/data/node-access";
import { inTeamOf } from "@/lib/data/teams/resource-team";
import { requireActiveTeamId } from "@/lib/membership";
import * as logs from "@/lib/logs/session";
import { sessionEventStream } from "@/lib/attach/event-stream";
import { SessionLimitError } from "@/lib/attach/live-session-guard";
import { logsStreamName, openLogs } from "@/lib/logs/follow";
import { parseLogWindow } from "@/lib/logs/window";
import { logMaxDays } from "@/lib/data/instance-settings/settings-store";
import { userFacingMessage } from "@/lib/graphql/mask-error";
import { crossSiteRefused, isCrossSite } from "@/lib/http/same-origin";
import { errorResponse, withRequestLocale } from "@/lib/i18n/request";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = withRequestLocale(async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/apps/[id]/logs">,
) {
  if (isCrossSite(request)) return crossSiteRefused();

  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: appId } = await ctx.params;
  return inTeamOf("app", appId, () => followLogs(request, appId, user.id));
});

async function followLogs(
  request: NextRequest,
  appId: string,
  userId: string,
): Promise<Response> {
  const target = request.nextUrl.searchParams.get("container") ?? undefined;
  // Number(null) is 0 (finite), so a missing param must fall back to 500, never --tail 0 (follow-only, empty viewer).
  const rawTail = request.nextUrl.searchParams.get("tail");
  const parsedTail = rawTail !== null ? Number(rawTail) : NaN;
  const tail = Number.isFinite(parsedTail)
    ? Math.min(Math.max(Math.trunc(parsedTail), 0), 5000)
    : 500;
  const window = parseLogWindow(
    request.nextUrl.searchParams,
    await logMaxDays(),
  );

  const resolved = await resolveLogsTarget(appId, target);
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
    memberHoldsAppCapability(userId, teamId, appId, "view_logs"),
  );
  let session;
  try {
    const { handle, close } = await openLogs(
      appId,
      { ...resolved, server: resolved.server! },
      tail,
      window,
    );
    session = logs.open(
      { appId, teamId, userId, authorize },
      logsStreamName(resolved.group),
      handle,
      close,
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
  ctx: RouteContext<"/api/apps/[id]/logs">,
) {
  if (isCrossSite(request)) return crossSiteRefused();
  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: appId } = await ctx.params;
  const sessionId = request.nextUrl.searchParams.get("sessionId") ?? "";
  const session = sessionId ? logs.get(sessionId, appId) : undefined;
  // Only the opener may close it: a session id is otherwise a capability to cut short somebody else's stream.
  if (session && session.userId === user.id) logs.destroy(sessionId);
  return Response.json({ ok: true });
});
