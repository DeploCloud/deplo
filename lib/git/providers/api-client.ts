import { assertSafeOutboundUrl } from "../../outbound-url";
import { HOSTS } from "./hosts";
import type { GitCredential, GitProviderApi } from "./types";

const UA = "deplo";
const MAX_FILE_BYTES = 1_000_000;
export const PER_PAGE = 100;
export const REPO_PAGES = 5;

function url(c: GitCredential, path: string): string {
  const origin = HOSTS[c.provider]?.apiBaseUrl ?? c.baseUrl;
  return `${origin.replace(/\/+$/, "")}${path}`;
}

const FULL_NAME_RE = /^[\w.~-]+(?:\/[\w.~-]+)+$/;

export function assertFullName(fullName: string): string {
  if (!FULL_NAME_RE.test(fullName)) throw new Error("Invalid repository");
  return fullName;
}

const REQUEST_TIMEOUT_MS = 15_000;

// ponytail: a redirect is refused, not re-validated; re-check each hop if a git host needs one.
function timedFetch(
  target: string,
  init: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  return fetch(target, {
    ...init,
    // A 302 is the way out of the address check, so redirects are refused.
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
}

export async function call(
  c: GitCredential,
  path: string,
  init: RequestInit & { auth: Record<string, string>; timeoutMs?: number },
): Promise<Response> {
  const { auth, timeoutMs, ...rest } = init;
  // ponytail: checked before each call, not at connect; pin the dialed address with an undici Agent if rebinding matters.
  if (!HOSTS[c.provider]?.apiBaseUrl && !c.allowPrivate)
    await assertSafeOutboundUrl(c.baseUrl, "Address", { allowHttp: true });
  const jsonBody = rest.body != null && !(rest.body instanceof FormData);
  const res = await timedFetch(
    url(c, path),
    {
      ...rest,
      headers: {
        Accept: "application/json",
        "User-Agent": UA,
        ...auth,
        ...(jsonBody ? { "Content-Type": "application/json" } : {}),
        ...(rest.headers as Record<string, string> | undefined),
      },
    },
    timeoutMs,
  );
  if (res.status >= 300 && res.status < 400) {
    const to = res.headers.get("location") ?? "";
    throw new Error(
      `${HOSTS[c.provider].label} answered with a redirect (${res.status})` +
        (to ? ` to ${to.slice(0, 200)}` : "") +
        ". Deplo does not follow redirects here. Point this connection at the address that answers directly.",
    );
  }
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300).trim();
    throw new Error(
      `${HOSTS[c.provider].label} request failed (${res.status})` +
        (detail ? `: ${detail}` : ""),
    );
  }
  return res;
}

export async function json<T>(
  c: GitCredential,
  path: string,
  init: RequestInit & { auth: Record<string, string>; timeoutMs?: number },
): Promise<T> {
  return (await call(c, path, init)).json() as Promise<T>;
}

async function readCapped(res: Response): Promise<Buffer | null> {
  if (!res.ok) return null;
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > MAX_FILE_BYTES) return null;
  const buf = await res
    .arrayBuffer()
    .then((b) => Buffer.from(b))
    .catch(() => null);
  if (buf == null || buf.byteLength > MAX_FILE_BYTES) return null;
  return buf;
}

export async function fetchRaw(
  c: GitCredential,
  path: string,
  auth: Record<string, string>,
): Promise<Buffer | null> {
  const res = await timedFetch(url(c, path), {
    headers: { "User-Agent": UA, ...auth },
  });
  return readCapped(res);
}

export async function readProviderText(
  api: GitProviderApi,
  c: GitCredential,
  fullName: string,
  ref: string,
  path: string,
): Promise<string | null> {
  const bytes = await api.readFileBytes(c, fullName, ref, path);
  return bytes ? bytes.toString("utf8") : null;
}
