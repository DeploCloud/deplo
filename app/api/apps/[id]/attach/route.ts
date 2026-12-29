import { type NextRequest } from "next/server";
import { getCurrentUser, whileSignedIn } from "@/lib/auth/current-user";
import { requireActiveTeamId } from "@/lib/membership";
import { resolveAttachTarget } from "@/lib/data/console";
import {
  memberHoldsAppCapability,
  requireAppCapability,
} from "@/lib/data/node-access";
import { inTeamOf } from "@/lib/data/resource-team";
import * as attach from "@/lib/attach/session";
import { sessionEventStream } from "@/lib/attach/event-stream";
import { SessionLimitError } from "@/lib/attach/live-session-guard";
import { connectAgent } from "@/lib/infra/agent-client/connect";
import { userFacingMessage } from "@/lib/graphql/mask-error";
import { crossSiteRefused, isCrossSite } from "@/lib/http/same-origin";
import { readJsonCapped } from "@/lib/http/body-cap";
import { errorResponse, withRequestLocale } from "@/lib/i18n/request";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = withRequestLocale(async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/apps/[id]/attach">,
) {
  if (isCrossSite(request)) return crossSiteRefused();

  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: appId } = await ctx.params;
  return inTeamOf("app", appId, () => openConsole(request, appId, user.id));
});

async function openConsole(
  request: NextRequest,
  appId: string,
  userId: string,
): Promise<Response> {
  const params = request.nextUrl.searchParams;
  const target = params.get("container") ?? undefined;
  const cols = clampDim(params.get("cols"), 80, 500);
  const rows = clampDim(params.get("rows"), 24, 300);

  const resolved = await resolveAttachTarget(appId, target);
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

  // Bind the session to the caller and active team; POST/DELETE re-check both, so the id alone never keeps a demoted caller writing to PID 1.
  const teamId = await requireActiveTeamId();
  const authorize = await whileSignedIn(userId, () =>
    memberHoldsAppCapability(userId, teamId, appId, "open_app_console"),
  );

  const tty = resolved.instance.tty;
  let session;
  try {
    const conn = await connectAgent(resolved.server!.id);
    const handle = conn.attach(appId, resolved.instance.name, tty, cols, rows);
    session = attach.open(
      { kind: "app", appId, teamId, userId, authorize },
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
  return sessionEventStream(request, session, attach.subscribe);
}

export const POST = withRequestLocale(async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/apps/[id]/attach">,
) {
  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: appId } = await ctx.params;
  let body:
    { sessionId?: unknown; data?: unknown; resize?: unknown } | Response;
  try {
    body = await readJsonCapped(request);
  } catch {
    return errorResponse("routes.invalidBody", 400);
  }
  if (body instanceof Response) return body;
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  const data = typeof body.data === "string" ? body.data : "";
  if (!sessionId) return errorResponse("routes.missingSession", 400);

  const session = attach.get(sessionId, appId, "app");
  if (!session) return errorResponse("routes.noSession", 404);

  if (!(await stillAuthorized(appId, session, user.id)))
    return errorResponse("routes.forbidden", 403);

  const resize = parseResize(body.resize);
  if (resize) {
    session.handle.resize?.(resize.cols, resize.rows);
    return Response.json({ ok: true });
  }

  session.handle.write(data);
  return Response.json({ ok: true });
});

async function stillAuthorized(
  appId: string,
  session: attach.AttachSession,
  userId: string,
): Promise<boolean> {
  if (session.userId !== userId) return false;
  try {
    const { teamId } = await inTeamOf("app", appId, () =>
      requireAppCapability(appId, "open_app_console"),
    );
    if (teamId !== session.teamId) return false;
    return true;
  } catch {
    return false;
  }
}

function clampDim(raw: string | null, fallback: number, max: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : fallback;
}

function parseResize(raw: unknown): { cols: number; rows: number } | null {
  if (!raw || typeof raw !== "object") return null;
  const { cols, rows } = raw as { cols?: unknown; rows?: unknown };
  const c = Number(cols);
  const r = Number(rows);
  if (!Number.isFinite(c) || !Number.isFinite(r) || c <= 0 || r <= 0)
    return null;
  return {
    cols: Math.min(Math.floor(c), 500),
    rows: Math.min(Math.floor(r), 300),
  };
}

export const DELETE = withRequestLocale(async function DELETE(
  request: NextRequest,
  ctx: RouteContext<"/api/apps/[id]/attach">,
) {
  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: appId } = await ctx.params;
  const sessionId = request.nextUrl.searchParams.get("sessionId") ?? "";
  const session = sessionId ? attach.get(sessionId, appId, "app") : undefined;
  if (session) {
    // Detach is a mutation on a live session: gate it exactly like a write.
    if (!(await stillAuthorized(appId, session, user.id)))
      return errorResponse("routes.forbidden", 403);
    attach.destroy(sessionId);
  }
  return Response.json({ ok: true });
});
