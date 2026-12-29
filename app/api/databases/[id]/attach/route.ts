import { type NextRequest } from "next/server";
import { getCurrentUser, whileSignedIn } from "@/lib/auth/current-user";
import { isCrossSite, crossSiteRefused } from "@/lib/http/same-origin";
import { readJsonCapped } from "@/lib/http/body-cap";
import { inTeamOf } from "@/lib/data/resource-team";
import { memberHoldsTeamWide, requireActiveTeamId } from "@/lib/membership";
import { resolveDatabaseAttachTarget } from "@/lib/data/database-console";
import * as attach from "@/lib/attach/session";
import { sessionEventStream } from "@/lib/attach/event-stream";
import { SessionLimitError } from "@/lib/attach/live-session-guard";
import { connectAgent } from "@/lib/infra/agent-client/connect";
import { userFacingMessage } from "@/lib/graphql/mask-error";
import { errorResponse, withRequestLocale } from "@/lib/i18n/request";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = withRequestLocale(async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/databases/[id]/attach">,
) {
  if (isCrossSite(request)) return crossSiteRefused();
  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: databaseId } = await ctx.params;
  return inTeamOf("database", databaseId, () =>
    openConsole(request, databaseId, user.id),
  );
});

async function openConsole(
  request: NextRequest,
  databaseId: string,
  userId: string,
): Promise<Response> {
  const params = request.nextUrl.searchParams;
  const target = params.get("container") ?? undefined;
  const cols = clampDim(params.get("cols"), 80, 500);
  const rows = clampDim(params.get("rows"), 24, 300);

  const resolved = await resolveDatabaseAttachTarget(databaseId, target);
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
    memberHoldsTeamWide(userId, teamId, "open_database_console"),
  );

  const tty = resolved.instance.tty;
  let session;
  try {
    const conn = await connectAgent(resolved.serverId);
    const handle = conn.attach(
      databaseId,
      resolved.instance.name,
      tty,
      cols,
      rows,
    );
    session = attach.open(
      {
        kind: "database",
        appId: databaseId,
        teamId,
        userId,
        authorize,
      },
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
  ctx: RouteContext<"/api/databases/[id]/attach">,
) {
  if (isCrossSite(request)) return crossSiteRefused();
  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: databaseId } = await ctx.params;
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

  const session = attach.get(sessionId, databaseId, "database");
  if (!session) return errorResponse("routes.noSession", 404);

  if (!(await stillAuthorized(session, user.id)))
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
  session: attach.AttachSession,
  userId: string,
): Promise<boolean> {
  return session.userId === userId && (await session.authorize());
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
  ctx: RouteContext<"/api/databases/[id]/attach">,
) {
  if (isCrossSite(request)) return crossSiteRefused();
  const user = await getCurrentUser();
  if (!user) return errorResponse("auth.unauthorized", 401);

  const { id: databaseId } = await ctx.params;
  const sessionId = request.nextUrl.searchParams.get("sessionId") ?? "";
  const session = sessionId
    ? attach.get(sessionId, databaseId, "database")
    : undefined;
  if (session) {
    if (!(await stillAuthorized(session, user.id)))
      return errorResponse("routes.forbidden", 403);
    attach.destroy(sessionId);
  }
  return Response.json({ ok: true });
});
