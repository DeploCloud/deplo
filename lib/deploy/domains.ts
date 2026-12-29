import "server-only";

import { friendlyWord } from "../domains/friendly-words";
import { WILDCARD_DOMAIN, WILDCARD_SUFFIXES } from "../domains/wildcard-dns";
import { hash6 } from "./routing";
import type { CertProvider } from "../types/domain";
import { canonicalHost } from "../host-address";
import {
  ipLabel,
  labelToIp,
  WILDCARD_HEXIP_EMBEDDED_RE,
  WILDCARD_HEXIP_RE,
  wildcardEmbeddedIp,
} from "./domains/ip-label";
import { instanceHost } from "./domains/machine-addresses";

export {
  isIpv4,
  isWildcardIp,
  isLoopbackIp,
  isPrivateIpv4,
} from "./domains/ip";
export {
  ipToHex,
  hexToIp,
  ipLabel,
  wildcardEmbeddedIp,
} from "./domains/ip-label";
export {
  runsInContainer,
  __setRunsInContainerForTest,
  sameMachineHost,
  instanceHost,
  instanceAddresses,
  deploHostSelfAddresses,
  isDeploHostServer,
  isThisMachineAddress,
  isBuildFallbackServer,
} from "./domains/machine-addresses";
export {
  certResolver,
  LETSENCRYPT_DOMAINS_PER_TEAM_CAP,
  assertLetsencryptQuota,
  servesOwnCertificate,
  temporaryAddressTls,
  domainTlsConfig,
  domainScheme,
  blueprintWantsTls,
} from "./domains/tls";

export function panelFallbackHost(ip = instanceHost()): string {
  return `deplo-${ipLabel(ip)}.${WILDCARD_DOMAIN}`;
}

// A host minted before deplo.site keeps answering, so the panel still owns its old address.
export function isPanelFallbackHost(
  name: string,
  ip = instanceHost(),
): boolean {
  const host = name.trim().toLowerCase();
  const label = ipLabel(ip);
  return WILDCARD_SUFFIXES.some((s) => host === `deplo-${label}.${s}`);
}

// Keeps the zone the host was minted in: an existing .nip.io name only changes its IP.
export function rehostWildcard(name: string, ip: string): string {
  return name.replace(
    WILDCARD_HEXIP_RE,
    (whole, hex: string, v6: string, suffix: string) =>
      labelToIp(hex, v6) ? `-${ipLabel(ip)}.${suffix}` : whole,
  );
}

export function rehostEmbeddedWildcard(
  value: string,
  fromIp: string,
  toIp: string,
): string {
  const from = canonicalHost(fromIp);
  return value.replace(
    WILDCARD_HEXIP_EMBEDDED_RE,
    (whole, hex: string, v6: string, suffix: string) =>
      labelToIp(hex, v6) === from ? `-${ipLabel(toIp)}.${suffix}` : whole,
  );
}

interface BlueprintHosts {
  autoDomain?: string | null;
  extraDomains?:
    | { service: string; port: number; host: string; path?: string | null }[]
    | null;
  env?: { key: string; value: string }[];
}

export function rehostBlueprintHosts<T extends BlueprintHosts>(
  input: T,
  fromIp: string,
  toIp: string | null,
): T {
  if (fromIp === toIp) return input;
  const minted = (host: string) =>
    wildcardEmbeddedIp(host) === canonicalHost(fromIp);
  // A target with no known address cannot have a generated name; keeping this one would route to the wrong machine.
  if (toIp === null)
    return {
      ...input,
      autoDomain:
        input.autoDomain && minted(input.autoDomain) ? null : input.autoDomain,
      extraDomains: input.extraDomains
        ? input.extraDomains.filter((e) => !minted(e.host))
        : input.extraDomains,
    };
  const rehostHost = (host: string): string =>
    minted(host) ? rehostWildcard(host, toIp) : host;
  return {
    ...input,
    autoDomain: input.autoDomain
      ? rehostHost(input.autoDomain)
      : input.autoDomain,
    extraDomains: input.extraDomains?.length
      ? input.extraDomains.map((e) => ({ ...e, host: rehostHost(e.host) }))
      : input.extraDomains,
    env: input.env?.length
      ? input.env.map((e) => ({
          ...e,
          value: rehostEmbeddedWildcard(e.value, fromIp, toIp),
        }))
      : input.env,
  };
}

export function randomWord(): string {
  return friendlyWord();
}

export function wildcardDomain(
  label: string,
  words: string,
  ip = instanceHost(),
  zone?: string | null,
): string {
  const clean = (s: string): string =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/^-+|-+$/g, "");
  // The instance's own zone: its wildcard record already names the server, so the label carries no address.
  if (zone) {
    const said = clean(words).slice(0, 40).replace(/-+$/, "");
    const head = clean(label)
      .slice(0, Math.max(1, 62 - said.length))
      .replace(/-+$/, "");
    return `${head}-${said}.${zone}`;
  }
  const addr = ipLabel(ip);
  // An IPv6 label is long; the words give way first so the whole name stays one 63-character label.
  const said = clean(words)
    .slice(0, Math.max(1, 59 - addr.length))
    .replace(/-+$/, "");
  const tail = `${said}-${addr}`;
  const head = clean(label)
    .slice(0, Math.max(1, 62 - tail.length))
    .replace(/-+$/, "");
  return `${head}-${tail}.${WILDCARD_DOMAIN}`;
}

export function productionDomain(
  slug: string,
  ip = instanceHost(),
  zone?: string | null,
): string {
  return wildcardDomain(slug, randomWord(), ip, zone);
}

export function previewHost(opts: {
  appId: string;
  slug: string;
  prNumber: number;
  baseDomain?: string | null;
  https?: boolean;
  ip?: string;
  zone?: string | null;
}): { host: string; certProvider: CertProvider } {
  const label = `${opts.slug}-pr-${opts.prNumber}`;
  const base = (opts.baseDomain ?? "").trim().replace(/^\.+|\.+$/g, "");
  if (base) {
    // DNS takes 63 characters a label; a cut one names its App by hash, as two may start alike.
    const tail = `-${hash6(opts.appId)}-pr-${opts.prNumber}`;
    const fits =
      label.length <= 63
        ? label
        : `${opts.slug.slice(0, 63 - tail.length)}${tail}`;
    return {
      host: `${fits}.${base}`.toLowerCase(),
      certProvider: opts.https === false ? "none" : "letsencrypt",
    };
  }
  return {
    host: wildcardDomain(
      label,
      hash6(`${opts.appId}:${opts.prNumber}`),
      opts.ip,
      opts.zone,
    ),
    certProvider: opts.zone ? "letsencrypt" : "none",
  };
}

export function isValidPreviewBaseDomain(base: string): boolean {
  const clean = base
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .toLowerCase();
  if (!clean || clean.length > 200) return false;
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(
    clean,
  );
}
