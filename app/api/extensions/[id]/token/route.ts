import { type NextRequest } from "next/server";

import { getCurrentUser } from "@/lib/auth/current-user";
import { issueContextToken } from "@/lib/data/extension-pages";
import { crossSiteRefused, isCrossSite } from "@/lib/http/same-origin";
import { errorResponse, withRequestLocale } from "@/lib/i18n/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The Shell renews its Extension Context Token here, in the team its x-deplo-team header names or, with ?area=instance, in none.
export const POST = withRequestLocale(async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/extensions/[id]/token">,
) {
  if (isCrossSite(request)) return crossSiteRefused();
  if (!(await getCurrentUser())) return errorResponse("auth.unauthorized", 401);
  const { id } = await ctx.params;
  try {
    const issued = await issueContextToken(
      id,
      request.nextUrl.searchParams.get("area") === "instance"
        ? "instance"
        : "team",
    );
    if (issued) return Response.json(issued);
  } catch {}
  return errorResponse("routes.forbidden", 403);
});
