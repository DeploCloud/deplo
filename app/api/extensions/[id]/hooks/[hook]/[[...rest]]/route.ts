import type { NextRequest } from "next/server";

import { refuseWhileFrozen } from "@/lib/data/deplo-move/freeze";
import { experimentalFeaturesOn } from "@/lib/data/experimental-features/settings";
import type { WebhookAnswer, WebhookRequest } from "@deplocloud/sdk/manifest";
import {
  isWebhookSecret,
  publicWebhook,
  receiveWebhook,
  type WebhookResult,
} from "@/lib/extensions/webhooks";
import { readTextCapped } from "@/lib/http/body-cap";
import { clientAddress } from "@/lib/http/client-address";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 256 * 1024;
const ANSWERS = {
  accepted: [202, "Accepted"],
  unknown: [404, "Webhook not found"],
  paused: [503, "The extension is paused: try again later"],
  limited: [429, "Too many requests"],
  failed: [502, "The extension did not answer"],
  timeout: [504, "The extension took too long to answer"],
} as const;

// Whoever calls a public webhook reads whose problem it is.
const owned = (status: number, message: string) =>
  status === 429
    ? { code: "rate_limited", message, owner: "billing" }
    : status === 413
      ? { code: "invalid_request", message, owner: "billing" }
      : { code: "unavailable", message, owner: "deplo" };

const reowned = async (res: Response, headers?: HeadersInit) =>
  Response.json(
    { error: owned(res.status, (await res.json()).error) },
    { status: res.status, headers },
  );

function answer(
  result: Exclude<WebhookResult, { kind: "answer" }>["kind"],
  isPublic = false,
  retryAfterSec?: number,
): Response {
  const [status, message] = ANSWERS[result];
  return Response.json(
    status < 400
      ? { status: message }
      : {
          error:
            isPublic && result !== "unknown" ? owned(status, message) : message,
        },
    {
      status,
      headers: {
        "Referrer-Policy": "no-referrer",
        ...(retryAfterSec && { "Retry-After": String(retryAfterSec) }),
      },
    },
  );
}

const NO_BODY = [204, 205, 304];

// It leaves from the panel's own address: whatever the worker wrote, a browser gives it no power there.
function workerAnswer({ status, headers, body }: WebhookAnswer): Response {
  const res = new Response(NO_BODY.includes(status) ? null : (body ?? ""), {
    status,
    headers,
  });
  res.headers.set("Referrer-Policy", "no-referrer");
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
  if (!res.headers.has("Cache-Control"))
    res.headers.set("Cache-Control", "no-store");
  return res;
}

// A panel session or a proxy's own login never reaches an extension.
const PRIVATE_HEADER = /^(cookie|proxy-|x-deplo-)/;

// Two addresses: an installation's, where the secret is the whole of the check, and by slug a public one,
// where the extension's worker is.
async function handle(
  request: NextRequest,
  ctx: RouteContext<"/api/extensions/[id]/hooks/[hook]/[[...rest]]">,
) {
  const { id, hook, rest = [] } = await ctx.params;
  // No slug has an underscore.
  const isPublic = !id.startsWith("ext_");
  if (!isPublic && !(rest.length === 1 && isWebhookSecret(id, hook, rest[0])))
    return answer("unknown");
  // Each part comes decoded: joined, a `%2F` would read as one more part.
  if (rest.some((part) => part.includes("/"))) return answer("unknown");
  if (!(await experimentalFeaturesOn())) return answer("unknown");
  const installationId = isPublic ? await publicWebhook(id, hook) : id;
  if (!installationId) return answer("unknown");
  const paused = await refuseWhileFrozen();
  if (paused)
    return isPublic ? reowned(paused, { "Retry-After": "60" }) : paused;
  const body = await readTextCapped(request, MAX_BODY);
  if (body instanceof Response) return isPublic ? reowned(body) : body;
  const result = await receiveWebhook(
    installationId,
    hook,
    {
      method: request.method as WebhookRequest["method"],
      headers: Object.fromEntries(
        [...request.headers].filter(([k]) => !PRIVATE_HEADER.test(k)),
      ),
      query: Object.fromEntries(request.nextUrl.searchParams),
      body,
      ...(isPublic && { path: rest.join("/") }),
    },
    { public: isPublic, ip: clientAddress(request.headers) },
  );
  return result.kind === "answer"
    ? workerAnswer(result.answer)
    : answer(
        result.kind,
        isPublic,
        "retryAfterSec" in result ? result.retryAfterSec : undefined,
      );
}

export {
  handle as GET,
  handle as POST,
  handle as PUT,
  handle as PATCH,
  handle as DELETE,
};
