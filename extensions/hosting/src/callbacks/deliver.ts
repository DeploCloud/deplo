import { attempt } from "../shared/host";
import type { IntegrationRow } from "../shared/types";
import { signature } from "./sign";

export interface Delivery {
  /** The billing answered with a 2xx. */
  received: boolean;
  /** The HTTP status, or the code of a request that had no answer. */
  why: string;
  /** What the billing wrote, for staff alone: it may repeat the body, so it is never stored. */
  said: string;
}

/** One attempt. An address Deplo has not approved is FORBIDDEN, and nothing leaves. */
export async function deliver(
  { callback_url, callback_secret }: IntegrationRow,
  body: string,
): Promise<Delivery> {
  const r = await attempt("net.fetch", {
    url: callback_url!,
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-deplo-signature": await signature(callback_secret, body),
    },
    body,
  });
  if (r.code !== undefined) return { received: false, why: r.code, said: "" };
  const { status, headers, body: text } = r.value;
  return {
    received: status >= 200 && status < 300,
    why: String(status),
    said: headers["content-type"]?.startsWith("text/plain")
      ? text.replace(/\s+/g, " ").trim().slice(0, 200)
      : "",
  };
}
