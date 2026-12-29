import "server-only";

import { userError } from "../../i18n/user-error";
import type { CertProvider, DomainEntrypoint } from "../../types/domain";
import { isIpv4, isLoopbackIp, isPrivateIpv4 } from "./ip";
import { wildcardEmbeddedIp } from "./ip-label";

export function certResolver(): string {
  return process.env.DEPLO_CERT_RESOLVER?.trim() || "letsencrypt";
}

export const LETSENCRYPT_DOMAINS_PER_TEAM_CAP = 50;

export function assertLetsencryptQuota(
  currentCount: number,
  provider: CertProvider | undefined,
): void {
  if ((provider ?? "none") !== "letsencrypt") return;
  if (currentCount >= LETSENCRYPT_DOMAINS_PER_TEAM_CAP) {
    throw userError("domains.letsencryptLimit", {
      max: LETSENCRYPT_DOMAINS_PER_TEAM_CAP,
    });
  }
}

function cloudflareCertResolver(): string {
  return process.env.DEPLO_CLOUDFLARE_CERT_RESOLVER?.trim() || "cloudflare";
}

// A temporary address nothing outside reaches. No authority can validate it, and every failed try counts
// against Let's Encrypt's limits, so its router keeps HTTPS on the proxy's own certificate.
// KEEP IN SYNC with private_generated_host in scripts/install/panel/host-helpers.sh.
function isPrivateTemporaryAddress(name: string): boolean {
  const ip = wildcardEmbeddedIp(name);
  return ip != null && (isPrivateIpv4(ip) || isLoopbackIp(ip));
}

// A panel host served over HTTPS on the proxy's own certificate, with none ordered.
// KEEP IN SYNC with own_certificate_host in scripts/install/panel/host-helpers.sh.
export function servesOwnCertificate(host: string): boolean {
  return isIpv4(host) || isPrivateTemporaryAddress(host);
}

// Nobody can install a certificate for a temporary address, so one on a public machine always asks for a real one.
// A private machine's stays as asked: nothing outside can validate it, so "custom" falls back to plain HTTP.
export function temporaryAddressTls(
  name: string,
  tls: { certProvider: CertProvider; entrypoint: DomainEntrypoint },
): { certProvider: CertProvider; entrypoint: DomainEntrypoint } {
  if (wildcardEmbeddedIp(name) == null) return tls;
  if (!isPrivateTemporaryAddress(name))
    return { certProvider: "letsencrypt", entrypoint: "websecure" };
  return tls.certProvider === "custom" || tls.certProvider === "cloudflare"
    ? { certProvider: "none", entrypoint: "web" }
    : tls;
}

export function domainTlsConfig(domain: {
  name?: string;
  entrypoint?: DomainEntrypoint;
  certProvider?: CertProvider;
  tunnel?: boolean;
}): { entrypoint: string; tls: boolean; certResolver: string } {
  // The tunnel's connector speaks plain HTTP to the proxy; Cloudflare serves the certificate.
  if (domain.tunnel) return { entrypoint: "web", tls: false, certResolver: "" };
  // A row written before temporaryAddressTls existed: "custom" there only ever served a self-signed certificate.
  if (
    domain.certProvider === "custom" &&
    domain.name &&
    wildcardEmbeddedIp(domain.name) != null
  )
    return {
      entrypoint: "websecure",
      tls: true,
      certResolver: isPrivateTemporaryAddress(domain.name)
        ? ""
        : certResolver(),
    };
  const provider = domain.certProvider ?? "letsencrypt";
  if (provider === "none") {
    return { entrypoint: "web", tls: false, certResolver: "" };
  }
  if (
    provider === "custom" ||
    (domain.name && isPrivateTemporaryAddress(domain.name))
  ) {
    return {
      entrypoint: domain.entrypoint ?? "websecure",
      tls: true,
      certResolver: "",
    };
  }
  const resolver =
    provider === "cloudflare" ? cloudflareCertResolver() : certResolver();
  return {
    entrypoint: domain.entrypoint ?? "websecure",
    tls: true,
    certResolver: resolver,
  };
}

export function domainScheme(domain: {
  certProvider?: CertProvider;
  proxied?: boolean | null;
}): "http" | "https" {
  return domain.proxied || domainTlsConfig(domain).tls ? "https" : "http";
}

export function blueprintWantsTls(
  hosts: (string | null | undefined)[],
  texts: (string | null | undefined)[],
): boolean {
  const haystack = texts.filter(Boolean).join("\n").toLowerCase();
  return hosts.some((h) => {
    const host = h
      ?.trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/$/, "");
    return !!host && haystack.includes(`https://${host}`);
  });
}
