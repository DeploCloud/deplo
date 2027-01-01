import {
  addressLabel,
  assertSafeOutboundUrl,
  fetchPublic,
} from "../../outbound-url";
import { HOSTS } from "./hosts";
import type { GitCredential, GitProviderApi } from "./types";
import { UserError, userError } from "../../i18n/user-error";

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
  if (!FULL_NAME_RE.test(fullName))
    throw userError("integrations.git.repoInvalid");
  return fullName;
}

const REQUEST_TIMEOUT_MS = 15_000;

// ponytail: a redirect is refused, not re-validated; re-check each hop if a git host needs one.
async function timedFetch(
  c: GitCredential,
  target: string,
  init: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  if (!HOSTS[c.provider]?.apiBaseUrl && !c.allowPrivate)
    await assertSafeOutboundUrl(c.baseUrl, addressLabel("address"), {
      allowHttp: true,
    });
  try {
    return await (c.allowPrivate ? fetch : fetchPublic)(target, {
      ...init,
      // A 302 is the way out of the address check, so redirects are refused.
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const cause = (e as { cause?: unknown }).cause;
    if (cause instanceof UserError) throw cause;
    throw userError("integrations.clone.unreachable", {
      host: new URL(target).host,
    });
  }
}

/** The sentence inside a host's JSON error, or the body itself when it holds none. */
function hostWords(body: string): string {
  let said: unknown;
  try {
    const e = JSON.parse(body);
    said = e?.error?.message ?? e?.message ?? e?.error_description ?? e?.error;
  } catch {}
  return (typeof said === "string" && said ? said : body).slice(0, 300).trim();
}

export async function call(
  c: GitCredential,
  path: string,
  init: RequestInit & { auth: Record<string, string>; timeoutMs?: number },
): Promise<Response> {
  const { auth, timeoutMs, ...rest } = init;
  const jsonBody = rest.body != null && !(rest.body instanceof FormData);
  const res = await timedFetch(
    c,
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
    const params = {
      provider: HOSTS[c.provider].label,
      status: String(res.status),
      to: to.slice(0, 200),
    };
    throw to
      ? userError("integrations.git.redirectTo", params)
      : userError("integrations.git.redirect", params);
  }
  if (!res.ok) {
    const detail = hostWords(await res.text().catch(() => ""));
    const params = {
      provider: HOSTS[c.provider].label,
      status: String(res.status),
      detail,
    };
    if (res.status === 401)
      throw userError("integrations.git.tokenRefused", params);
    throw detail
      ? userError("integrations.git.requestFailedDetail", params)
      : userError("integrations.git.requestFailed", params);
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

const LIST_PAGES = 10;

/** A list the host hands out in pages, up to ten of them. */
export async function allPages<T>(
  perPage: number,
  read: (page: number) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= LIST_PAGES; page++) {
    const rows = await read(page);
    out.push(...rows);
    if (rows.length < perPage) break;
  }
  return out;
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
  const res = await timedFetch(c, url(c, path), {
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
