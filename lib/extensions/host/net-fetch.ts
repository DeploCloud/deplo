import "server-only";

import {
  FETCH_LIMITS,
  type FetchResponse,
  type HostCallInput,
} from "@deplocloud/sdk/manifest";

import { UserError } from "../../i18n/user-error";
import { fetchPublic } from "../../outbound-url";
import { V1Error } from "./v1";

async function readCapped(
  res: Response,
): Promise<Pick<FetchResponse, "body" | "truncated">> {
  const decoder = new TextDecoder();
  let body = "";
  let left: number = FETCH_LIMITS.responseBytes;
  const reader = res.body?.getReader();
  for (;;) {
    const { done, value } = (await reader?.read()) ?? { done: true };
    if (done) return { body: body + decoder.decode(), truncated: false };
    body += decoder.decode(value.subarray(0, left), { stream: true });
    left -= value.length;
    if (left < 0) {
      await reader!.cancel().catch(() => {});
      return { body, truncated: true };
    }
  }
}

/** Sends one request the Judge allowed. A redirect is the answer, never followed: its address was not judged. */
export async function netFetch(
  input: HostCallInput<"net.fetch">,
  opts: { privateToo: boolean },
  send = fetchPublic,
): Promise<FetchResponse> {
  const { url, method = "GET", headers, body } = input;
  // Under the 10 s of a run, so a slow host answers the worker instead of ending it.
  const timeoutMs = input.timeoutMs ?? FETCH_LIMITS.timeoutMs;
  if (body !== undefined && (method === "GET" || method === "HEAD"))
    throw new V1Error("BAD_INPUT", `A ${method} request has no body.`);
  try {
    const res = await send(
      url,
      {
        method,
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      },
      opts,
    );
    return {
      status: res.status,
      // Iterating yields each set-cookie apart: only get() joins them.
      headers: Object.fromEntries(
        [...res.headers.keys()].map((n) => [n, res.headers.get(n)!]),
      ),
      ...(await readCapped(res)),
    };
  } catch (e) {
    const cause = (e as { cause?: unknown }).cause;
    if (e instanceof UserError || cause instanceof UserError)
      throw new V1Error("FORBIDDEN", "The address is private or internal.");
    if ((e as Error).name === "TimeoutError")
      throw new V1Error("TIMEOUT", `No answer in ${timeoutMs / 1000} s.`);
    const code = (cause as { code?: unknown } | undefined)?.code;
    throw new V1Error(
      "UNAVAILABLE",
      `The request failed${typeof code === "string" ? `: ${code}` : ""}.`,
    );
  }
}
