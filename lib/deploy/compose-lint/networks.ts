import yaml from "../../yaml";

import { brandName } from "../../branding/current";
import {
  INFRA_NETWORK,
  PLATFORM_NETWORKS,
  isTenantNetwork,
  isTenantNetworkName,
} from "../network";
import {
  composeTruthy,
  interpolates,
  isInterpolated,
  loadComposeDoc,
  servicesOf,
} from "./document";
import { isReservedSharedName } from "./reserved-names";

export function serviceClaimedNames(name: string, svc: unknown): string[] {
  const out = [name];
  const host =
    svc && typeof svc === "object" && !Array.isArray(svc)
      ? (svc as Record<string, unknown>).hostname
      : null;
  if (typeof host === "string" && host.trim() !== "") out.push(host.trim());
  return out;
}

const rec = (v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;

/** The services of the same file one extends, nearest first: compose merges them into it. */
export function extendedServices(
  services: Record<string, unknown>,
  name: string,
): string[] {
  const seen = new Set([name]);
  for (let at = name; ;) {
    const ext = rec(services[at])?.extends;
    const base =
      typeof ext === "string"
        ? ext
        : rec(ext)?.file == null
          ? rec(ext)?.service
          : null;
    if (typeof base !== "string" || !rec(services[base]) || seen.has(base))
      return [...seen].slice(1);
    seen.add((at = base));
  }
}

// An inherited hostname claims a name exactly like a written one.
export function inheritExtendedHostnames(
  services: Record<string, unknown>,
): void {
  for (const [name, raw] of Object.entries(services)) {
    const svc = rec(raw);
    if (!svc || svc.hostname != null || svc.extends == null) continue;
    const host = extendedServices(services, name)
      .map((base) => rec(services[base])!.hostname)
      .find((h) => h != null);
    if (host != null) svc.hostname = host;
  }
}

export function composeServiceReservedClaim(
  composeYaml: string | null | undefined,
  service: string,
): string | null {
  if (!composeYaml) return isReservedSharedName(service) ? service : null;
  let doc: { services?: Record<string, unknown> } | null;
  try {
    doc = yaml.load(composeYaml) as {
      services?: Record<string, unknown>;
    } | null;
  } catch {
    return null;
  }
  const services = doc?.services;
  if (!services || typeof services !== "object" || Array.isArray(services))
    return isReservedSharedName(service) ? service : null;
  return serviceReservedClaim(service, services[service]);
}

export function serviceReservedClaim(
  name: string,
  svc: unknown,
): string | null {
  return serviceClaimedNames(name, svc).find(isReservedSharedName) ?? null;
}

function resolvedNetworkName(key: string, raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const n = raw as Record<string, unknown>;
  if (typeof n.name === "string" && n.name.trim() !== "") return n.name.trim();
  const ext = n.external;
  if (ext && typeof ext === "object" && !Array.isArray(ext)) {
    const name = (ext as Record<string, unknown>).name;
    if (typeof name === "string" && name.trim() !== "") return name.trim();
    return key;
  }
  return composeTruthy(ext) ? key : null;
}

// The platform's names take a compose PROJECT PREFIX on a host: Traefik's is `traefik_deplo-socket`.
export function isDeploNetwork(name: string): boolean {
  const n = name.trim();
  if (isTenantNetwork(n)) return true;
  if ((PLATFORM_NETWORKS as readonly string[]).includes(n)) return true;
  if (n.endsWith("_deplo-socket") || n.endsWith("_deplo-internal")) return true;
  return /^deplo-[a-z0-9][a-z0-9_.-]*_default$/i.test(n);
}

// Resolved by NAME, not by key: a `default` pinned to a `deplo-env-` name joins another team's network.
export function sharedNetworkKeys(doc: { networks?: unknown }): Set<string> {
  const keys = new Set<string>([INFRA_NETWORK]);
  const declared = doc.networks;
  if (!declared || typeof declared !== "object" || Array.isArray(declared))
    return keys;
  for (const [key, raw] of Object.entries(
    declared as Record<string, unknown>,
  )) {
    const target = resolvedNetworkName(key, raw);
    if (target && isDeploNetwork(target)) keys.add(key);
  }
  return keys;
}

/** The first network of a stack that Docker would name like another tenant's, or null. */
export function composeTakesTenantNetwork(
  doc: { networks?: unknown } | null,
  stack: string,
): string | null {
  const declared = doc?.networks;
  if (!declared || typeof declared !== "object" || Array.isArray(declared))
    return null;
  return (
    Object.entries(declared as Record<string, unknown>).find(
      ([key, raw]) =>
        key !== INFRA_NETWORK &&
        resolvedNetworkName(key, raw) === null &&
        isTenantNetworkName(`${stack}_${key}`),
    )?.[0] ?? null
  );
}

function joinsSharedNetwork(
  svc: Record<string, unknown>,
  shared: Set<string>,
): boolean {
  if (shared.size === 0) return false;
  const n = svc.networks;
  const keys = Array.isArray(n)
    ? n.map(String)
    : n && typeof n === "object"
      ? Object.keys(n as object)
      : null;
  if (keys) return keys.some((k) => shared.has(k) || interpolates(k));
  // A service that declares no `networks:` joins `default`, which is a key like any other.
  return shared.has("default");
}

export function composeClaimsReservedName(composeYaml: string): string | null {
  const doc = loadComposeDoc<{
    services?: Record<string, unknown>;
    networks?: unknown;
  }>(composeYaml);
  const services = doc?.services;
  if (!services || typeof services !== "object" || Array.isArray(services))
    return null;
  const shared = sharedNetworkKeys(doc ?? {});
  inheritExtendedHostnames(services);
  for (const [name, raw] of Object.entries(services)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    // It joins what the services it extends join, too.
    const joins = [name, ...extendedServices(services, name)].some((n) =>
      joinsSharedNetwork(services[n] as Record<string, unknown>, shared),
    );
    if (!joins) continue;
    const claim = serviceReservedClaim(name, raw);
    if (claim) return claim;
  }
  return null;
}

export function composeInterpolatedHostname(
  composeYaml: string,
): string | null {
  const services = servicesOf(composeYaml);
  if (!services) return null;
  for (const [name, svc] of Object.entries(services)) {
    const host = (svc as Record<string, unknown> | null)?.hostname;
    if (isInterpolated(host)) return name;
  }
  return null;
}

export function interpolatedHostnameMessage(service: string): string {
  return (
    `\`hostname\` on service \`${service}\` is filled in from a variable, so ${brandName()} ` +
    `cannot tell which name that container answers to on its network. Write the ` +
    `value in the compose file.`
  );
}

function foreignNetworkKeys(networks: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [key, raw] of Object.entries(networks)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const n = raw as Record<string, unknown>;
    const target = resolvedNetworkName(key, raw);
    if (target !== null && isDeploNetwork(target)) continue;
    const pinnedName =
      typeof n.name === "string" && n.name.trim() !== "" ? n.name.trim() : null;
    const pinned =
      (n.external != null && n.external !== false) ||
      pinnedName !== null ||
      (n.driver_opts != null &&
        typeof n.driver_opts === "object" &&
        Object.keys(n.driver_opts as object).length > 0) ||
      (typeof n.driver === "string" &&
        (/^(macvlan|ipvlan|host)$/i.test(n.driver.trim()) ||
          interpolates(n.driver))) ||
      takesPublicRange(n.ipam);
    if (pinned) out.push(key);
  }
  return out;
}

// The server routes a network's subnet to its bridge, so a public range takes that traffic from everyone on it.
function takesPublicRange(ipam: unknown): boolean {
  const config = rec(ipam)?.config;
  return (Array.isArray(config) ? config : []).some((c) => {
    const subnet = rec(c)?.subnet;
    if (subnet == null) return false;
    const [address, prefix] = String(subnet).trim().split("/");
    const bits = Number(prefix);
    return !(
      (/^10\./.test(address) && bits >= 8) ||
      (/^172\.(1[6-9]|2\d|3[01])\./.test(address) && bits >= 12) ||
      (/^192\.168\./.test(address) && bits >= 16) ||
      (/^f[cd][0-9a-f]{2}:/i.test(address) && bits >= 8)
    );
  });
}

export function composeJoinsForeignNetwork(composeYaml: string): boolean {
  const doc = loadComposeDoc<{
    services?: Record<string, unknown>;
    networks?: unknown;
  }>(composeYaml);
  const declared =
    doc?.networks &&
    typeof doc.networks === "object" &&
    !Array.isArray(doc.networks)
      ? (doc.networks as Record<string, unknown>)
      : {};
  const foreign = new Set(foreignNetworkKeys(declared));
  if (foreign.size === 0) return false;
  // The render joins every service to `default` once one is kept off the Environment's network.
  if (foreign.has("default")) return true;
  const services = doc?.services;
  if (!services || typeof services !== "object") return false;
  for (const raw of Object.values(services)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    if (joinsSharedNetwork(raw as Record<string, unknown>, foreign))
      return true;
  }
  return false;
}
