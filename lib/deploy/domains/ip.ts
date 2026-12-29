import "server-only";

import { canonicalHost, canonicalIpv6 } from "../../host-address";

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isIpv4(s: string): boolean {
  const m = IPV4_RE.exec(s.trim());
  return !!m && m.slice(1).every((o) => Number(o) <= 255);
}

export function isIpv6(s: string): boolean {
  return s.includes(":") && canonicalIpv6(s.trim()) !== null;
}

// The only addresses a generated name can embed: an IPv4, or an IPv6 the internet routes (2000::/3).
export function isWildcardIp(s: string): boolean {
  if (isIpv4(s)) return true;
  const v6 = isIpv6(s) ? canonicalIpv6(s.trim())! : "";
  return /^[23][0-9a-f]{3}:/.test(v6);
}

export function isLoopbackIp(ip: string): boolean {
  return ip.startsWith("127.") || canonicalHost(ip) === "::1";
}

export function isPrivateIpv4(ip: string): boolean {
  if (ip.startsWith("10.") || ip.startsWith("192.168.")) return true;
  if (ip.startsWith("169.254.")) return true;
  const m = /^(100|172)\.(\d{1,3})\./.exec(ip);
  if (!m) return false;
  const second = Number(m[2]);
  return m[1] === "100"
    ? second >= 64 && second <= 127
    : second >= 16 && second <= 31;
}
