import type { NextRequest } from "next/server";

import { refuseWhileFrozen } from "@/lib/data/deplo-move/freeze";
import { experimentalFeaturesOn } from "@/lib/data/experimental-features/settings";
import type { WebhookRequest } from "@deplocloud/sdk/manifest";
import { isWebhookSecret, receiveWebhook } from "@/lib/extensions/webhooks";
import { readTextCapped } from "@/lib/http/body-cap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 256 * 1024;
const ANSWERS = {
  accepted: [202, "Accepted"],
  unknown: [404, "Webhook not found"],
  paused: [503, "The extension is paused: try again later"],
  limited: [429, "Too many requests"],
} as const;

function answer(result: keyof typeof ANSWERS): Response {
  const [status, message] = ANSWERS[result];
  return Response.json(
    status < 400 ? { status: message } : { error: message },
    { status, headers: { "Referrer-Policy": "no-referrer" } },
  );
}

// A panel session or a proxy's own login never reaches an extension.
const PRIVATE_HEADER = /^(cookie|proxy-|x-deplo-)/;

// Anyone with the address calls an extension's webhook: the secret in it is the whole of the check.
async function handle(
  request: NextRequest,
  ctx: RouteContext<"/api/extensions/[id]/hooks/[hook]/[secret]">,
) {
  const { id, hook, secret } = await ctx.params;
  if (!isWebhookSecret(id, hook, secret) || !(await experimentalFeaturesOn()))
    return answer("unknown");
  const paused = await refuseWhileFrozen();
  if (paused) return paused;
  const body = await readTextCapped(request, MAX_BODY);
  if (body instanceof Response) return body;
  const result = await receiveWebhook(id, hook, {
    method: request.method as WebhookRequest["method"],
    headers: Object.fromEntries(
      [...request.headers].filter(([k]) => !PRIVATE_HEADER.test(k)),
    ),
    query: Object.fromEntries(request.nextUrl.searchParams),
    body,
  });
  return answer(result);
}

export {
  handle as GET,
  handle as POST,
  handle as PUT,
  handle as PATCH,
  handle as DELETE,
};
