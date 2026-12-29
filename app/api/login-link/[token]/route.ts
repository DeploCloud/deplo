import {
  openLoginLink,
  refusedLink,
} from "@/lib/data/account-links/login-link";
import { refuseWhileFrozen } from "@/lib/data/deplo-move/freeze";
import { clientAddressKey } from "@/lib/http/client-address";
import { rateLimit } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Its own handler: without one Next answers HEAD by running GET, and a link preview would spend the link.
export async function HEAD() {
  return new Response(null, { status: 204 });
}

export async function GET(
  request: Request,
  ctx: { params: Promise<{ token: string }> },
) {
  const paused = await refuseWhileFrozen();
  if (paused) return paused;
  const { ok } = await rateLimit(
    `login-link:${clientAddressKey(request.headers)}`,
    { limit: 20, windowMs: 60_000 },
  );
  const { token } = await ctx.params;
  // Relative: the cookies just set belong to the address the browser used, which may not be the panel's own.
  return new Response(null, {
    status: 303,
    headers: {
      location: ok ? await openLoginLink(token) : await refusedLink("busy"),
      "cache-control": "no-store",
    },
  });
}
