import type { WebhookAnswer, WebhookRequest } from "@deplocloud/sdk/manifest";
import type { Refusal } from "../shared/types";

export const answer = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): WebhookAnswer => ({
  status,
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

export const refusal = (
  status: number,
  { code, message, owner, retryAfter }: Refusal,
): WebhookAnswer =>
  answer(
    status,
    { error: { code, message, owner } },
    retryAfter ? { "retry-after": String(retryAfter) } : {},
  );

/** One request of a billing. */
export async function handleBilling(
  request: WebhookRequest,
): Promise<WebhookAnswer> {
  if (request.path === "v1/ping")
    return answer(200, {
      integration: { name: "Billing", type: "custom" },
      version: "v1",
    });
  return refusal(404, {
    code: "not_found",
    message: "This address is not part of the billing API.",
    owner: "billing",
  });
}
