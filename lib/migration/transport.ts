import { userError } from "../i18n/user-error";
import { isInstanceAdmin } from "../membership";
import { fetchPublic } from "../outbound-url";
import { messageOf } from "../utils";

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
  const at = `at ${baseUrl}`;
  if (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  )
    return `${panel.name} did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds ${at}. It may be slow, or something on the way is dropping the connection.`;

  const cause =
    err instanceof Error
      ? (err.cause as { code?: string } | undefined)
      : undefined;
  const code = typeof cause?.code === "string" ? cause.code : "";
  const message = messageOf(err);

  switch (code) {
    case "ECONNREFUSED":
      return panel.portHint
        ? `Nothing is listening ${at}. Check the port - ${panel.name} serves ${panel.portHint} unless it is behind a proxy.`
        : `Nothing is listening ${at}. Check the address.`;
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return `That address does not resolve (${baseUrl}). Check the hostname.`;
    case "ECONNRESET":
    case "EPIPE":
      return `The connection to ${baseUrl} was cut before ${panel.name} answered. If ${panel.name} is on plain http there, use http:// rather than https://.`;
    case "EHOSTUNREACH":
    case "ENETUNREACH":
    case "ETIMEDOUT":
    case "UND_ERR_CONNECT_TIMEOUT":
      return `Could not reach ${baseUrl} - no route to it from this machine. If it is on a private network, an instance admin has to allow that.`;
    case "CERT_HAS_EXPIRED":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "ERR_TLS_CERT_ALTNAME_INVALID": {
      if (isBareIpHttps(baseUrl))
        return `${baseUrl} answered with a certificate this machine does not trust (${code}) - which is what an IP address gets, because the certificate is issued for the panel's NAME. Put the address you open ${panel.name} on in your browser here. The machine's own address is asked for at the next step, and it is not this field.`;
      if (!panel.portHint)
        return `The https certificate ${at} is not one this machine trusts (${code}). Use the address you open ${panel.name} on, with a valid certificate.`;
      const host = hostOf(baseUrl);
      const via = host ? `, typically http://${host}${panel.portHint}` : "";
      return `The https certificate ${at} is not one this machine trusts (${code}). Deplo cannot be told to accept it - use ${panel.name}'s plain http address instead${via}.`;
    }
    case "ERR_SSL_WRONG_VERSION_NUMBER":
    case "EPROTO":
      return `${baseUrl} answered, but not over https. Try http:// instead.`;
    default:
      return `Could not reach ${panel.name} ${at}${code ? ` (${code})` : ""}: ${message}.`;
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
  const front = res.headers.get("cf-ray") ? "Cloudflare" : "A proxy";
  throw new PanelUnreachableError(
    `${front} answered for ${hostOf(baseUrl) || baseUrl}, but nothing is running behind it (${res.status}). Check the panel is up, or point Deplo at its own address.`,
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
