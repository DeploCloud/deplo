import { type NextRequest } from "next/server";

import { getCurrentUser } from "@/lib/auth/current-user";
import { refuseWhileFrozen } from "@/lib/data/deplo-move/freeze";
import { callExtensionFunction } from "@/lib/data/extensions/pages";
import { readJsonCapped } from "@/lib/http/body-cap";
import { crossSiteRefused, isCrossSite } from "@/lib/http/same-origin";
import { errorResponse, withRequestLocale } from "@/lib/i18n/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 256 * 1024;
const STATUS: Record<string, number> = {
  EXPIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  BAD_INPUT: 400,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  UNAVAILABLE: 503,
  TIMEOUT: 504,
  INTERNAL: 500,
};

// The Shell runs one of the installation's functions for its page: { token, fn, input }.
export const POST = withRequestLocale(async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/extensions/[id]/call">,
) {
  const paused = await refuseWhileFrozen();
  if (paused) return paused;
  if (isCrossSite(request)) return crossSiteRefused();
  if (!(await getCurrentUser())) return errorResponse("auth.unauthorized", 401);
  const { id } = await ctx.params;
  let body: unknown;
  try {
    body = await readJsonCapped(request, MAX_BODY);
  } catch {
    body = null;
  }
  if (body instanceof Response) return body;
  if (!body || typeof body !== "object")
    return Response.json(
      { ok: false, error: { code: "BAD_INPUT", message: "Not JSON." } },
      { status: 400 },
    );
  const { token, fn, input } = body as Record<string, unknown>;
  const answer = await callExtensionFunction(id, { token, fn, input });
  return Response.json(answer, {
    status: answer.ok ? 200 : (STATUS[answer.error.code] ?? 500),
  });
});
