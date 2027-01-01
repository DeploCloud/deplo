import type { SourceCredential } from "../source";
import {
  type PanelIdentity,
  panelSaid,
  refuseRedirect,
  REQUEST_TIMEOUT_MS,
  sendRequest,
} from "../transport";
import { reportText } from "../report-text";

export const COOLIFY_PANEL: PanelIdentity = {
  name: "Coolify",
  portHint: ":8000",
};

// ponytail: one bucket per process; a multi-instance control plane wants it in Postgres.
const RATE_PER_MINUTE = 150;
const buckets = new Map<string, { tokens: number; refilledAt: number }>();

const blockedUntil = new Map<string, number>();

const RATE_LIMIT_RETRIES = 5;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function take(baseUrl: string): Promise<void> {
  for (;;) {
    const now = Date.now();
    const until = blockedUntil.get(baseUrl) ?? 0;
    if (until > now) {
      await sleep(Math.min(until - now, 1_000));
      continue;
    }
    const b = buckets.get(baseUrl) ?? {
      tokens: RATE_PER_MINUTE,
      refilledAt: now,
    };
    const refill = ((now - b.refilledAt) / 60_000) * RATE_PER_MINUTE;
    b.tokens = Math.min(RATE_PER_MINUTE, b.tokens + Math.max(0, refill));
    b.refilledAt = now;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      buckets.set(baseUrl, b);
      return;
    }
    buckets.set(baseUrl, b);
    await sleep(Math.ceil(60_000 / RATE_PER_MINUTE));
  }
}

export function __resetCoolifyRateLimitForTest(): void {
  buckets.clear();
  blockedUntil.clear();
}

export class CoolifyHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "CoolifyHttpError";
  }
}

function refusalMessage(status: number, body: string): string {
  const said = panelSaid(body);

  if (status === 403 && /API is disabled/i.test(said))
    return reportText("coolify.apiOff", { said });
  if (status === 403 && /not allowed to access the API/i.test(said))
    return reportText("coolify.ipNotAllowed", { said });
  if (status === 403 && /Missing required permissions/i.test(said))
    return reportText("coolify.missingPermissions", { said });
  if (status === 401)
    return reportText("coolify.tokenRefused", { said: said || "none" });
  if (status === 400)
    return said || reportText("coolify.refusedStatus", { status });
  if (status === 429)
    return reportText("coolify.rateLimited", { said: said || "none" });
  return reportText("coolify.requestFailed", { status, said: said || "none" });
}

function retryAfterMs(res: Response, attempt: number): number {
  const raw = res.headers.get("retry-after");
  const secs = raw === null ? NaN : Number(raw);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 60_000);
  return Math.min(2_000 * 2 ** attempt, 30_000);
}

export async function request(
  c: SourceCredential,
  method: "GET" | "POST",
  path: string,
  init: { params?: Record<string, string | undefined>; body?: unknown } = {},
): Promise<Response> {
  const url = new URL(`${c.baseUrl}/api/v1/${path.replace(/^\/+/, "")}`);
  for (const [k, v] of Object.entries(init.params ?? {}))
    if (v !== undefined) url.searchParams.set(k, v);

  const send = () => {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "deplo",
      Authorization: `Bearer ${c.apiKey}`,
    };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    return sendRequest(
      c.baseUrl,
      url.toString(),
      {
        method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
      COOLIFY_PANEL,
    );
  };

  for (let attempt = 0; ; attempt++) {
    await take(c.baseUrl);
    const res = await send();
    if (res.status !== 429 || attempt >= RATE_LIMIT_RETRIES) {
      refuseRedirect(res, COOLIFY_PANEL);
      return res;
    }
    blockedUntil.set(c.baseUrl, Date.now() + retryAfterMs(res, attempt));
  }
}

export async function get<T>(
  c: SourceCredential,
  path: string,
  params?: Record<string, string | undefined>,
): Promise<T> {
  const res = await request(c, "GET", path, { params });
  if (!res.ok)
    throw new CoolifyHttpError(
      res.status,
      refusalMessage(res.status, await res.text().catch(() => "")),
    );
  return (await res.json()) as T;
}

export async function getOr<T>(
  c: SourceCredential,
  path: string,
  fallback: T,
): Promise<T> {
  try {
    return await get<T>(c, path);
  } catch (e) {
    if (e instanceof CoolifyHttpError && (e.status === 404 || e.status === 405))
      return fallback;
    throw e;
  }
}

export async function post<T>(
  c: SourceCredential,
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await request(c, "POST", path, { body: body ?? {} });
  if (!res.ok)
    throw new CoolifyHttpError(
      res.status,
      refusalMessage(res.status, await res.text().catch(() => "")),
    );
  return (await res.json().catch(() => null)) as T;
}
