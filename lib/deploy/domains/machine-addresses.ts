import "server-only";

import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { canonicalHost } from "../../host-address";
import { publicBaseUrl } from "../../public-url";
import {
  isIpv4,
  isIpv6,
  isLoopbackIp,
  isPrivateIpv4,
  isWildcardIp,
} from "./ip";
import { wildcardEmbeddedIp } from "./ip-label";

function allNicIpv4(): string[] {
  const addrs: string[] = [];
  const nets = networkInterfaces();
  for (const key of Object.keys(nets)) {
    for (const a of nets[key] ?? []) {
      const fam = String(a.family);
      if ((fam === "IPv4" || fam === "4") && !a.internal && isIpv4(a.address)) {
        addrs.push(a.address);
      }
    }
  }
  return addrs;
}

// Global IPv6 only: a link-local fe80:: is on every machine and says nothing about which one this is.
function allNicIpv6(): string[] {
  const addrs: string[] = [];
  for (const list of Object.values(networkInterfaces()))
    for (const a of list ?? [])
      if (!a.internal && "scopeid" in a && a.scopeid === 0)
        addrs.push(a.address);
  return addrs;
}

let containerForTest: boolean | undefined;

/** Whether this process runs in a container, where 127.0.0.1 is its own and not the host's. */
export function runsInContainer(): boolean {
  if (containerForTest !== undefined) return containerForTest;
  try {
    readFileSync("/.dockerenv");
    return true;
  } catch {
    return false;
  }
}

export function __setRunsInContainerForTest(inside?: boolean): void {
  containerForTest = inside;
}

export function sameMachineHost(): string {
  if (!runsInContainer()) return "127.0.0.1";
  try {
    const lines = readFileSync("/proc/net/route", "utf8").split("\n").slice(1);
    for (const line of lines) {
      const [, dest, gw, , , , , mask] = line.split(/\s+/);
      if (dest !== "00000000" || mask !== "00000000" || !gw) continue;
      const n = parseInt(gw, 16);
      const ip = [
        n & 255,
        (n >> 8) & 255,
        (n >> 16) & 255,
        (n >> 24) & 255,
      ].join(".");
      if (isIpv4(ip) && ip !== "0.0.0.0") return ip;
    }
  } catch {}
  return "127.0.0.1";
}

function detectNicIpv4(): string | null {
  const addrs = allNicIpv4();
  if (addrs.length === 0) return null;
  return addrs.find((a) => !isPrivateIpv4(a)) ?? addrs[0];
}

const warned = new Set<string>();
function warnOnce(key: string, msg: string): void {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[deplo] ${msg}`);
}

export function instanceHost(): string {
  const fromEnv = process.env.DEPLO_SERVER_IP?.trim();
  if (fromEnv) {
    if (isIpv4(fromEnv)) return fromEnv;
    if (isWildcardIp(fromEnv)) return canonicalHost(fromEnv);
    warnOnce(
      "bad-server-ip",
      `DEPLO_SERVER_IP="${fromEnv}" is not a public IPv4 or IPv6 and was ignored.`,
    );
  }

  const pub = process.env.DEPLO_PUBLIC_URL?.trim();
  if (pub) {
    try {
      const host = new URL(pub).hostname.replace(/^\[(.*)\]$/, "$1");
      if (isWildcardIp(host)) return canonicalHost(host);
      const embedded = wildcardEmbeddedIp(host);
      if (embedded) return embedded;
    } catch {}
  }

  const nic = detectNicIpv4();
  if (nic) return nic;

  warnOnce(
    "loopback-fallback",
    "Could not determine this server's public IP; falling back to 127.0.0.1. " +
      "Generated URLs will only work on this machine. " +
      "Set DEPLO_SERVER_IP=<public IP> and restart.",
  );
  return "127.0.0.1";
}

// The Deplo host's address of each kind, as the installer measured them from the host itself.
export function instanceAddresses(): { v4: string | null; v6: string | null } {
  const pick = (raw: string | undefined, ok: (s: string) => boolean) => {
    const s = raw?.trim() ?? "";
    return s && ok(s) && isWildcardIp(s) ? canonicalHost(s) : null;
  };
  const primary = instanceHost();
  return {
    v4:
      pick(process.env.DEPLO_SERVER_IPV4, isIpv4) ??
      (isIpv4(primary) && !isLoopbackIp(primary) ? primary : null),
    v6:
      pick(process.env.DEPLO_SERVER_IPV6, isIpv6) ??
      (isIpv6(primary) ? primary : null),
  };
}

const SELF_ADDRESSES_TTL_MS = 30_000;
let selfAddresses: { at: number; key: string; value: Set<string> } | null =
  null;

export function deploHostSelfAddresses(): Set<string> {
  const now = Date.now();
  const key = `${process.env.DEPLO_SERVER_IP}|${process.env.DEPLO_SERVER_IPV4}|${process.env.DEPLO_SERVER_IPV6}|${process.env.DEPLO_PUBLIC_URL}|${publicBaseUrl()}`;
  if (
    selfAddresses?.key !== key ||
    now - selfAddresses.at > SELF_ADDRESSES_TTL_MS
  )
    selfAddresses = { at: now, key, value: computeSelfAddresses() };
  return selfAddresses.value;
}

function computeSelfAddresses(): Set<string> {
  const addrs = new Set<string>();
  const add = (v?: string | null) => {
    const s = canonicalHost(v);
    if (s) addrs.add(s);
  };
  add(process.env.DEPLO_SERVER_IP);
  add(process.env.DEPLO_SERVER_IPV4);
  add(process.env.DEPLO_SERVER_IPV6);
  for (const pub of [process.env.DEPLO_PUBLIC_URL?.trim(), publicBaseUrl()]) {
    if (!pub) continue;
    try {
      add(new URL(pub).hostname);
    } catch {}
  }
  for (const nic of allNicIpv4()) add(nic);
  for (const nic of allNicIpv6()) add(nic);
  const gateway = sameMachineHost();
  if (gateway !== "127.0.0.1") add(gateway);
  return addrs;
}

/** The server the installer enrolled for the machine Deplo runs on (ADR-0050): an identity, never an address. */
export function isDeploHostServer(
  server: { deploHost?: boolean | null } | null | undefined,
): boolean {
  return server?.deploHost === true;
}

/** Whether an address someone handed Deplo is one of this machine's own: a hint about that address, never who a server is. */
export function isThisMachineAddress(
  address: string | null | undefined,
  self: ReadonlySet<string> = deploHostSelfAddresses(),
): boolean {
  const a = canonicalHost(address);
  return !!a && self.has(a);
}

export function isBuildFallbackServer(server: {
  buildFallback: boolean | null;
  deploHost?: boolean | null;
}): boolean {
  return server.buildFallback ?? isDeploHostServer(server);
}
