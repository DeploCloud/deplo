import { userError } from "../i18n/user-error";
import { isInstanceAdmin } from "../membership";
import { fetchPublic } from "../outbound-url";
import { messageOf } from "../utils";
import { reportText } from "./report-text";

export const REQUEST_TIMEOUT_MS = 15_000;

export interface PanelIdentity {
  name: string;
  /** The port it serves plain http on. An installed Deplo has none: it answers on https alone. */
  portHint?: string;
}

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

let testFetch: FetchLike | null = null;

export function __setMigrationFetchForTest(fn: FetchLike): void {
  testFetch = fn;
}

export function __resetMigrationFetchForTest(): void {
  testFetch = null;
}

// Only an instance admin may reach inside; anyone else is held to public addresses at connect time too.
async function doFetch(
  input: string,
  init: RequestInit,
  privateOk: boolean,
): Promise<Response> {
  if (testFetch) return testFetch(input, init);
  const inside = privateOk || (await isInstanceAdmin().catch(() => false));
  return inside ? fetch(input, init) : fetchPublic(input, init);
}

function retrySignal(caller: AbortSignal | null | undefined): AbortSignal {
  const fresh = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return caller && !caller.aborted ? AbortSignal.any([caller, fresh]) : fresh;
}

function isBareIpHttps(baseUrl: string): boolean {
  try {
    const u = new URL(baseUrl);
    if (u.protocol !== "https:") return false;
    return (
      /^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname) || u.hostname.includes(":")
    );
  } catch {
    return false;
  }
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return "";
  }
}

export function describeTransportError(
  err: unknown,
  baseUrl: string,
  panel: PanelIdentity,
): string {
  if (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  )
    return reportText("connect.timeout", {
      panel: panel.name,
      seconds: REQUEST_TIMEOUT_MS / 1000,
      url: baseUrl,
    });

  const cause =
    err instanceof Error
      ? (err.cause as { code?: string } | undefined)
      : undefined;
  const code = typeof cause?.code === "string" ? cause.code : "";
  const message = messageOf(err);

  switch (code) {
    case "ECONNREFUSED":
      return panel.portHint
        ? reportText("connect.refusedPort", {
            url: baseUrl,
            panel: panel.name,
            port: panel.portHint.slice(1),
          })
        : reportText("connect.refused", { url: baseUrl });
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return reportText("connect.unresolved", { url: baseUrl });
    case "ECONNRESET":
    case "EPIPE":
      return reportText("connect.cut", { url: baseUrl, panel: panel.name });
    case "EHOSTUNREACH":
    case "ENETUNREACH":
    case "ETIMEDOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
      return reportText("connect.noRoute", { url: baseUrl });
    case "CERT_HAS_EXPIRED":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "ERR_TLS_CERT_ALTNAME_INVALID": {
      if (isBareIpHttps(baseUrl))
        return reportText("connect.ipCertificate", {
          url: baseUrl,
          code,
          panel: panel.name,
        });
      if (!panel.portHint)
        return reportText("connect.certificate", {
          url: baseUrl,
          code,
          panel: panel.name,
        });
      const host = hostOf(baseUrl);

      return reportText("connect.certificatePlain", {
        url: baseUrl,
        code,
        panel: panel.name,
        example: host ? `http://${host}${panel.portHint}` : "none",
      });
    }
    case "ERR_SSL_WRONG_VERSION_NUMBER":
    case "EPROTO":
      return reportText("connect.notHttps", { url: baseUrl });
    default:
      return reportText("connect.failed", {
        panel: panel.name,
        url: baseUrl,
        code: code || "none",
        error: message,
      });
  }
}

export class PanelUnreachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PanelUnreachableError";
  }
}

const GATEWAY_STATUS = new Set([
  502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527,
]);

function refuseGateway(res: Response, baseUrl: string): void {
  if (!GATEWAY_STATUS.has(res.status)) return;
  const front = res.headers.get("cf-ray") ? "Cloudflare" : "proxy";
  throw new PanelUnreachableError(
    reportText("connect.gateway", {
      front,
      host: hostOf(baseUrl) || baseUrl,
      status: res.status,
    }),
  );
}

export function panelSaid(body: string): string {
  let said = body.trim();
  try {
    const parsed = JSON.parse(said) as { message?: unknown };
    if (typeof parsed?.message === "string") said = parsed.message.trim();
  } catch {}
  return said.startsWith("<") ? "" : said.slice(0, 300);
}

const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "EPIPE",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

const RETRY_DELAYS_MS = [300, 1_200];

function isTransient(err: unknown): boolean {
  if (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  )
    return true;
  const cause =
    err instanceof Error
      ? (err.cause as { code?: string } | undefined)
      : undefined;
  return typeof cause?.code === "string" && TRANSIENT_CODES.has(cause.code);
}

export async function sendRequest(
  baseUrl: string,
  url: string,
  init: RequestInit,
  panel: PanelIdentity,
  privateOk = false,
): Promise<Response> {
  let last: unknown;
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await doFetch(
        url,
        attempt === 0 ? init : { ...init, signal: retrySignal(init.signal) },
        privateOk,
      );
      refuseGateway(res, baseUrl);
      return res;
    } catch (e) {
      if (e instanceof PanelUnreachableError) throw e;
      // The caller cancelled: no retry outlives that.
      if (init.signal?.aborted && init.signal.reason?.name !== "TimeoutError")
        throw e;
      last = e;
      if (attempt >= RETRY_DELAYS_MS.length || !isTransient(e)) break;
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }
  }
  throw new PanelUnreachableError(describeTransportError(last, baseUrl, panel));
}

// One attempt and no deadline of its own: a retry would resend a copy that may run for hours.
export async function openStream(
  baseUrl: string,
  url: string,
  init: RequestInit,
  panel: PanelIdentity,
  privateOk = false,
): Promise<Response> {
  try {
    const res = await doFetch(url, init, privateOk);
    refuseGateway(res, baseUrl);
    return res;
  } catch (e) {
    if (e instanceof PanelUnreachableError) throw e;
    throw new PanelUnreachableError(describeTransportError(e, baseUrl, panel));
  }
}

export function normalizeSourceBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  if (!URL.canParse(withScheme)) throw userError("move.address.invalid");
  const u = new URL(withScheme);
  if (u.username || u.password)
    throw userError("migrations.source.keyInAddress");
  const path = u.pathname
    .replace(/\/+$/, "")
    .replace(/\/api\/v1$/i, "")
    .replace(/\/api$/i, "");
  return `${u.origin}${path}`;
}

export function refuseRedirect(res: Response, panel: PanelIdentity): void {
  if (res.status < 300 || res.status >= 400) return;
  const to = res.headers.get("location") ?? "";
  throw to
    ? userError("migrations.source.redirectTo", {
        panel: panel.name,
        status: res.status,
        to: to.slice(0, 200),
      })
    : userError("migrations.source.redirect", {
        panel: panel.name,
        status: res.status,
      });
}
