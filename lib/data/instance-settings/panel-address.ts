import "server-only";

import { requireInstanceAdmin } from "../../membership";
import { isDeploHostServer, isIpv4 } from "../../deploy/domains";
import { classifyDnsRecords, type DnsTargets } from "../../deploy/cloudflare";
import { resolveHostIpv4, resolveHostIpv6 } from "../domains/dns-resolve";
import { isIpLiteral } from "../../host-address";
import { serverAddresses } from "../servers/addresses";
import { listAllServers } from "../servers/roster";
import { getInstanceSettings } from "./settings-store";
import { DEFAULT_LOCALE, type Locale } from "../../i18n/locales";
import { translateError, userError } from "../../i18n/user-error";

const HOST_RE = /^[a-z0-9.-]+(:\d{1,5})?$/i;

export function normalizePanelUrl(input: string): string {
  const raw = input.trim();
  // The panel is only ever served over https, whatever was pasted.
  const candidate = `https://${raw.replace(/^https?:\/\//i, "")}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw userError("instance.panelAddress.notAddress", { raw });
  }
  if (parsed.username || parsed.password)
    throw userError("instance.panelAddress.credentials");
  if (parsed.pathname !== "/" && parsed.pathname !== "")
    throw userError("instance.panelAddress.path");
  // An IPv4 is served on the proxy's own certificate; no route takes an IPv6.
  if (isIpLiteral(parsed.hostname) && !isIpv4(parsed.hostname))
    throw userError("instance.panelAddress.ip");
  if (!HOST_RE.test(parsed.host))
    throw userError("instance.panelAddress.hostname", { host: parsed.host });
  return `https://${parsed.host}`;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function schemeOf(url: string): string {
  try {
    return new URL(url).protocol;
  } catch {
    return "";
  }
}

export function noRouteReason(
  url: string,
  locale: Locale = DEFAULT_LOCALE,
): string | null {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    host = "";
  }
  const routable = host.includes(".") && !isIpLiteral(host);
  return routable ? null : translateError(locale, "instance.panel.notRouted");
}

export type PanelDnsStatus =
  "valid" | "cloudflare" | "misconfigured" | "pending" | "unknown";

export interface PanelDns {
  status: PanelDnsStatus;
  host: string;
  resolved: string[];
  ipv6: string | null;
}

/** Where the panel's address points, or `address` before the panel moves there. */
export async function checkPanelDns(
  address?: string | null,
): Promise<PanelDns> {
  await requireInstanceAdmin();
  const settings = await getInstanceSettings();
  let host = "";
  try {
    const url = address ? normalizePanelUrl(address) : settings.panelUrl;
    host = new URL(url).hostname;
  } catch {
    host = "";
  }
  const targets = await panelTargets(settings.deploHostIp);
  const ipv6 = targets.v6[0] ?? null;
  if (
    !host ||
    isIpLiteral(host) ||
    (targets.v4.length === 0 && targets.v6.length === 0)
  )
    return { status: "unknown", host, resolved: [], ipv6 };

  const [a, aaaa] = await Promise.all([
    resolveHostIpv4(host),
    resolveHostIpv6(host),
  ]);
  const resolved = [...a, ...aaaa];
  if (resolved.length === 0) return { status: "pending", host, resolved, ipv6 };
  return {
    status: classifyDnsRecords({ a, aaaa }, targets).status,
    host,
    resolved,
    ipv6,
  };
}

export async function panelTargets(
  deploHostIp: string | null,
): Promise<DnsTargets> {
  const self = (await listAllServers()).find((s) => isDeploHostServer(s));
  const known = await serverAddresses(self ?? null);
  if (!deploHostIp) return known;
  const key = deploHostIp.includes(":") ? "v6" : "v4";
  return { ...known, [key]: [...new Set([deploHostIp, ...known[key]])] };
}
