import type { WebhookAnswer, WebhookRequest } from "@deplocloud/sdk/manifest";
import { sha256 } from "../shared/crypto";
import type { Budget } from "../shared/host";
import { logRequest } from "../shared/log";
import { loadPanel } from "../shared/service";
import {
  type ApiCode,
  type IntegrationRow,
  type Refusal,
  refuse,
} from "../shared/types";
import { authenticate, canonicalIp } from "./auth";
import { isBillingId } from "./body";
import { ROUTES } from "./routes";
import type { Reply } from "./view";

export const answer = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): WebhookAnswer => ({
  status,
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

const STATUS: Record<ApiCode, number> = {
  invalid_request: 400,
  invalid_key: 401,
  ip_not_allowed: 403,
  staff_account: 403,
  not_found: 404,
  service_not_found: 404,
  customer_not_found: 404,
  order_conflict: 409,
  email_in_use: 409,
  different_service_type: 409,
  plan_too_small: 409,
  service_not_ready: 409,
  service_failed: 409,
  service_closed: 409,
  service_not_closing: 409,
  service_moving: 409,
  customer_activated: 409,
  customer_no_access: 409,
  customer_shared: 409,
  suspended_by_staff: 409,
  app_in_another_team: 409,
  product_not_found: 422,
  addon_not_available: 422,
  invalid_value: 422,
  rate_limited: 429,
  no_capacity: 503,
  server_unreachable: 503,
  unavailable: 503,
};
export const refusal = (
  status: number,
  { code, message, owner, retryAfter }: Refusal,
): WebhookAnswer =>
  answer(
    status,
    { error: { code, message, owner } },
    retryAfter ? { "retry-after": String(retryAfter) } : {},
  );

/** A code only the pages have is `unavailable` for a billing. */
export const known = (why: Refusal): Refusal & { code: ApiCode } => ({
  ...why,
  code: Object.hasOwn(STATUS, why.code) ? (why.code as ApiCode) : "unavailable",
});

const TABLE = Object.entries(ROUTES).map(([name, run]) => {
  const [method, path] = name.split(" ");
  const is = new RegExp(`^v1${path.replace(/\{\w+\}/, "([^/]+)")}$`);
  return { method, path, is, run };
});
type Route = (typeof TABLE)[number];

interface Entry {
  route: Route | undefined;
  id: string;
  integration: IntegrationRow | null;
  status: number;
  code: ApiCode | null;
}

/** One row a change; reads, refusals and unknown paths are counted in one row an hour. */
async function log(
  { method, ip }: WebhookRequest,
  { route, id, integration, status, code }: Entry,
): Promise<void> {
  // A key pasted in the place of a number has the form of one.
  const named = isBillingId(id) && !/dhk_/i.test(id);
  const row = {
    integration_id: integration?.id ?? null,
    method,
    // Whatever else was asked for may hold anything.
    path: route?.path ?? "unknown",
    status,
    code,
  };
  const from = ip ? canonicalIp(ip) : null;
  if (method === "GET" || !route || [401, 403, 429].includes(status)) {
    const hour = new Date().toISOString().slice(0, 13);
    // Without the address: who changes it at each request would fill the storage.
    const what = [hour, ...Object.values(row)];
    const id = await sha256(JSON.stringify(what));
    return logRequest({ ...row, ip: from, id });
  }
  return logRequest({
    ...row,
    ip: from,
    path: named ? row.path.replace(/\{\w+\}/, id) : row.path,
    order_id: named && route?.path.startsWith("/services") ? id : null,
  });
}

/** One request of a billing. */
export async function handleBilling(
  request: WebhookRequest,
  budget: Budget,
): Promise<WebhookAnswer> {
  const path = request.path ?? "";
  const route = TABLE.find(
    (r) => r.method === request.method && r.is.test(path),
  );
  const asked = {
    request,
    budget,
    id: route?.is.exec(path)?.[1] ?? "",
  };
  let integration: IntegrationRow | null = null;
  const end = (status: number, code: ApiCode | null) =>
    log(request, { route, id: asked.id, integration, status, code });
  try {
    const who = await authenticate(request);
    integration = who.integration;
    const done: Reply = await (async () => {
      if (who.refused) return { ok: false, error: who.refused };
      if (!route)
        return refuse(
          "not_found",
          "billing",
          "This address is not part of the billing API.",
        );
      await loadPanel();
      return route.run(Object.assign(asked, { integration: who.integration! }));
    })();
    if (done.ok) {
      await end(done.value.status, null);
      return answer(done.value.status, done.value.body);
    }
    const why = known(done.error);
    await end(STATUS[why.code], why.code);
    return refusal(STATUS[why.code], why);
  } catch (e) {
    await end(503, "unavailable");
    throw e;
  }
}
