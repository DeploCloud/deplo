import { X509Certificate, createPrivateKey } from "node:crypto";

import type { CustomCertificate } from "../../deploy/traefik-stack";

export type CertificatePair = CustomCertificate;

/** What a certificate says about itself: nothing here is stored, so it never drifts from the PEM. */
export type CertificateInfo = {
  fingerprint: string;
  subject: string;
  domains: string[];
  issuer: string;
  notBefore: string;
  notAfter: string;
  expired: boolean;
  expiresInDays: number;
};

export function certificateCovers(names: string[], host: string): boolean {
  const h = host.trim().toLowerCase();
  return names.some((raw) => {
    const n = raw.trim().toLowerCase();
    if (n === h) return true;
    if (!n.startsWith("*.")) return false;
    const dot = h.indexOf(".");
    return dot > 0 && h.slice(dot + 1) === n.slice(2);
  });
}

/** A certificate replaces one whose every name it covers too. */
export function supersedes(
  incoming: Set<string>,
  installed: string[],
): boolean {
  return installed.length > 0 && installed.every((name) => incoming.has(name));
}

export function describeCertificate(certPem: string): CertificateInfo {
  const cert = new X509Certificate(certPem);
  const cn = subjectCommonName(cert.subject);
  const domains = subjectAltNames(cert.subjectAltName);
  const notBefore = new Date(cert.validFrom);
  const notAfter = new Date(cert.validTo);
  const msLeft = notAfter.getTime() - Date.now();
  return {
    fingerprint: cert.fingerprint256,
    subject: cn || domains[0] || "Unnamed certificate",
    domains: domains.length > 0 ? domains : cn ? [cn] : [],
    issuer:
      subjectCommonName(cert.issuer) ||
      cert.issuer.split("\n")[0] ||
      "Unknown issuer",
    notBefore: notBefore.toISOString(),
    notAfter: notAfter.toISOString(),
    expired: msLeft < 0,
    expiresInDays: Math.floor(msLeft / 86_400_000),
  };
}

export function tryDescribeCertificate(
  certPem: string,
): CertificateInfo | null {
  try {
    return describeCertificate(certPem);
  } catch {
    return null;
  }
}

export function parseCertificate(input: CertificatePair): CertificatePair {
  const certPem = input.certPem.replace(/\r\n?/g, "\n").trim();
  const keyPem = input.keyPem.replace(/\r\n?/g, "\n").trim();
  if (!certPem.includes("BEGIN CERTIFICATE"))
    throw new Error(
      "That is not a certificate. Paste the PEM text, starting with -----BEGIN CERTIFICATE-----",
    );

  const chain = splitChain(certPem);
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(chain[0]);
  } catch (e) {
    throw new Error(
      `Deplo could not read that certificate: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  let key;
  try {
    key = createPrivateKey(keyPem);
  } catch {
    throw new Error(
      "Deplo could not read that private key. Paste the PEM text, starting with -----BEGIN PRIVATE KEY-----, and remove its passphrase if it has one.",
    );
  }
  if (!cert.checkPrivateKey(key)) {
    if (chain.slice(1).some((pem) => matchesKey(pem, key)))
      throw new Error(
        "That chain is upside down. Put your own certificate first and the intermediates after it.",
      );
    throw new Error("That private key does not belong to that certificate");
  }

  const notAfter = new Date(cert.validTo);
  if (notAfter.getTime() < Date.now())
    throw new Error(
      `That certificate expired on ${notAfter.toISOString().slice(0, 10)}. Renew it and upload the new one.`,
    );
  const notBefore = new Date(cert.validFrom);
  if (notBefore.getTime() > Date.now())
    throw new Error(
      `That certificate is not valid until ${notBefore.toISOString().slice(0, 10)}. Upload it on or after that date.`,
    );

  return { certPem: `${certPem}\n`, keyPem: `${keyPem}\n` };
}

function splitChain(pem: string): string[] {
  const end = "-----END CERTIFICATE-----";
  return pem
    .split(end)
    .map((part) => `${part}${end}`)
    .filter((part) => part.includes("BEGIN CERTIFICATE"));
}

function matchesKey(
  pem: string,
  key: ReturnType<typeof createPrivateKey>,
): boolean {
  try {
    return new X509Certificate(pem).checkPrivateKey(key);
  } catch {
    return false;
  }
}

function subjectCommonName(subject: string): string {
  for (const line of subject.split("\n")) {
    if (line.startsWith("CN=")) return line.slice(3).trim();
  }
  return "";
}

function subjectAltNames(altName: string | undefined): string[] {
  if (!altName) return [];
  return altName
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("DNS:"))
    .map((part) => part.slice(4).trim())
    .filter(Boolean);
}
