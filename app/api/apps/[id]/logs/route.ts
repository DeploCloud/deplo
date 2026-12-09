import { type NextRequest } from "next/server";
import { StringDecoder } from "node:string_decoder";
import { getCurrentUser, whileSignedIn } from "@/lib/auth/current-user";
import { resolveLogsTarget } from "@/lib/data/console";
import { memberHoldsAppCapability } from "@/lib/data/node-access";
import { requireActiveTeamId } from "@/lib/membership";
import * as logs from "@/lib/logs/session";
import { SessionLimitError } from "@/lib/live-session-guard";
import { logsStreamName, openLogs } from "@/lib/logs/follow";
import { parseLogWindow } from "@/lib/logs/window";
import { logMaxDays } from "@/lib/data/instance-settings/settings-store";
import { userFacingMessage } from "@/lib/graphql/mask-error";
import { crossSiteRefused, isCrossSite } from "@/lib/http/same-origin";
import { errorResponse, withRequestLocale } from "@/lib/i18n/request";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_QUEUED_CHUNKS = 1024;

export const GET = withRequestLocale(async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/apps/[id]/logs">,
) {
  if (isCrossSite(request)) return crossSiteRefused();

  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: appId } = await ctx.params;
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
  const authorize = await whileSignedIn(user.id, () =>
    memberHoldsAppCapability(user.id, teamId, appId, "view_logs"),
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
      { appId, teamId, userId: user.id, authorize },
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
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let unsubscribe: () => void = () => {};
      const closeStream = () => {
        unsubscribe();
        try {
          controller.close();
        } catch {}
      };
      const send = (event: string, data: string) => {
        const size = controller.desiredSize;
        if (size === null) return;
        if (size < -MAX_QUEUED_CHUNKS) {
          closeStream();
          return;
        }
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
        );
      };

      send("session", session.id);

      const decoder = new StringDecoder("utf8");
      unsubscribe = logs.subscribe(session, (chunk) => {
        try {
          const text = decoder.write(chunk);
          if (text) send("data", text);
        } catch {}
      });

      session.onExit = (error) => {
        try {
          if (error) send("failure", error);
          send("exit", "");
          controller.close();
        } catch {}
      };

      if (request.signal.aborted) {
        closeStream();
        return;
      }
      request.signal.addEventListener("abort", closeStream);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
});

export const DELETE = withRequestLocale(async function DELETE(
  request: NextRequest,
  ctx: RouteContext<"/api/apps/[id]/logs">,
) {
  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: appId } = await ctx.params;
  const sessionId = request.nextUrl.searchParams.get("sessionId") ?? "";
  const session = sessionId ? logs.get(sessionId, appId) : undefined;
  // Only the opener may close it: a session id is otherwise a capability to cut short somebody else's stream.
  if (session && session.userId === user.id) logs.destroy(sessionId);
  return Response.json({ ok: true });
});
