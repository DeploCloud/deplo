import "server-only";

import { wildcardSuffixGroup } from "../../domains/wildcard-dns";
import { canonicalIpv6 } from "../../host-address";
import { isIpv4, isIpv6, isWildcardIp } from "./ip";

export function ipToHex(ip: string): string {
  return ip
    .trim()
    .split(".")
    .map((o) => Number(o).toString(16).padStart(2, "0"))
    .join("");
}

export function hexToIp(hex: string): string | null {
  if (!/^[0-9a-f]{8}$/i.test(hex)) return null;
  const ip = [0, 2, 4, 6]
    .map((i) => parseInt(hex.slice(i, i + 2), 16))
    .join(".");
  return isIpv4(ip) ? ip : null;
}

// deplo.site reads the FIRST eight hex groups of a label, so `v6-` keeps a word like `cafe` out of the address.
// KEEP IN SYNC with `ip_label` in install.sh.
export function ipLabel(ip: string): string {
  const v6 = isIpv6(ip) ? canonicalIpv6(ip.trim())! : null;
  if (!v6) return ipToHex(ip);
  // A label cannot end in `-`, so an address that would compress at either end is spelled out whole.
  const groups = v6.startsWith("::") || v6.endsWith("::") ? expandIpv6(v6) : v6;
  return `v6-${groups.replace(/:/g, "-")}`;
}

function expandIpv6(v6: string): string {
  const [head, tail] = v6.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  return [...h, ...Array(8 - h.length - t.length).fill("0"), ...t].join(":");
}

export function labelToIp(hex: string | undefined, v6: string | undefined) {
  if (hex) return hexToIp(hex);
  const ip = canonicalIpv6((v6 ?? "").replace(/-/g, ":"));
  return ip && isWildcardIp(ip) ? ip : null;
}

const SUFFIX_GROUP = wildcardSuffixGroup();
const IP_LABEL = "(?:([0-9a-f]{8})|v6-([0-9a-f-]+))";
export const WILDCARD_HEXIP_RE = new RegExp(
  `-${IP_LABEL}\\.${SUFFIX_GROUP}$`,
  "i",
);
export const WILDCARD_HEXIP_EMBEDDED_RE = new RegExp(
  `-${IP_LABEL}\\.${SUFFIX_GROUP}`,
  "gi",
);

export function wildcardEmbeddedIp(name: string): string | null {
  const m = WILDCARD_HEXIP_RE.exec(name.trim());
  return m ? labelToIp(m[1], m[2]) : null;
}
