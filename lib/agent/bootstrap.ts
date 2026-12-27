import "server-only";

import { connect as tlsConnect } from "node:tls";
import {
  createHash,
  createHmac,
  timingSafeEqual,
  X509Certificate,
} from "node:crypto";
import { randomToken, sha256Hex } from "../crypto";
import { signAgentCsr, type SignedAgentCert } from "./pki";
import type { Server } from "../types/server";
import { PUBLIC_URL_PLACEHOLDER } from "../public-url";
import { isTestEnv } from "../db/pg";
import { userError } from "../i18n/user-error";

const BOOTSTRAP_TTL_MS = 60 * 60_000;

export interface MintedBootstrap {
  rawToken: string;
  stored: { tokenHash: string; expiresAt: string; usedAt: null };
}

export function mintBootstrap(): MintedBootstrap {
  const rawToken = randomToken(32);
  return { rawToken, stored: storedBootstrapFor(rawToken) };
}

export function storedBootstrapFor(
  rawToken: string,
): MintedBootstrap["stored"] {
  return {
    tokenHash: sha256Hex(rawToken),
    expiresAt: new Date(Date.now() + BOOTSTRAP_TTL_MS).toISOString(),
    usedAt: null,
  };
}

export function installCommand(opts: {
  baseUrl: string;
  rawToken: string;
  fingerprint: string;
  insecure?: boolean;
  pin?: string;
  storageOnly?: boolean;
  buildOnly?: boolean;
  importOnly?: boolean;
  /** A hosting Deplo's server: the installer keeps container users apart (DEP-287). */
  hosting?: boolean;
  /** The same server again: the installer replaces the agent it finds instead of stopping at it. */
  reinstall?: boolean;
}): string {
  const {
    baseUrl,
    rawToken,
    fingerprint,
    insecure,
    pin,
    storageOnly,
    buildOnly,
    importOnly,
    hosting,
    reinstall,
  } = opts;
  const fp = fingerprint ? ` '${fingerprint}'` : "";
  // Set after sudo, which drops the caller's environment - before it, the flag is silently ignored.
  const role = importOnly
    ? "DEPLO_IMPORT_ONLY=1 "
    : storageOnly
      ? "DEPLO_STORAGE_ONLY=1 "
      : buildOnly
        ? "DEPLO_BUILD_ONLY=1 "
        : "";
  const env = `${role}${hosting && !importOnly ? "DEPLO_HOSTING=1 " : ""}${reinstall ? "DEPLO_REINSTALL=1 " : ""}`;
  // Download then run, never curl | bash (a failed fetch exits 0 silently); --output, not -o, which ad blockers strip.
  // Into the home folder, not a fixed /tmp name another local user could plant or already own.
  // The token goes in on stdin (`-`): sudo's argv is readable by every local user for the whole install.
  return `curl ${curlFlags(insecure, pin)} '${baseUrl}/install-agent.sh' --output ~/deplo-agent-install.sh && echo '${rawToken}' | ${AS_ROOT} ${env && `env ${env}`}bash ~/deplo-agent-install.sh - '${baseUrl}'${fp}`;
}

export function uninstallCommand(opts: {
  baseUrl: string;
  insecure?: boolean;
  pin?: string;
}): string {
  return `curl ${curlFlags(opts.insecure, opts.pin)} '${opts.baseUrl}/uninstall.sh' --output ~/deplo-uninstall.sh && ${AS_ROOT} bash ~/deplo-uninstall.sh --yes --agent-only`;
}

// A minimal server logs in as root and has no sudo.
const AS_ROOT = "$(command -v sudo)";

// -k skips only the CA check: curl still refuses any key but the one Deplo read off its own address.
function curlFlags(insecure?: boolean, pin?: string): string {
  if (!insecure) return "-fsSL";
  return pin ? `-fsSLk --pinnedpubkey 'sha256//${pin}'` : "-fsSLk";
}

export async function controlPlaneCert(
  baseUrl: string,
): Promise<ControlPlaneCert> {
  const none = { fingerprint: "", insecure: false, pin: "" };
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return none;
  }
  if (url.protocol !== "https:") return none;
  if (baseUrl.replace(/\/+$/, "") === PUBLIC_URL_PLACEHOLDER) return none;
  const first = await readCert(url);
  const cert = first.fingerprint ? first : await readCert(url);
  if (!isTestEnv()) assertPinnableFingerprint(url, cert.fingerprint);
  return cert;
}

export function assertPinnableFingerprint(url: URL, fingerprint: string): void {
  if (url.protocol !== "https:" || fingerprint) return;
  throw userError("servers.enroll.certUnreadable", {
    origin: url.origin,
    host: url.hostname,
    port: url.port || "443",
  });
}

export type ControlPlaneCert = {
  fingerprint: string;
  insecure: boolean;
  // curl's --pinnedpubkey form: base64 sha256 of the certificate's public key.
  pin: string;
};

export function publicKeyPin(rawCert: Buffer): string {
  try {
    const spki = new X509Certificate(rawCert).publicKey.export({
      type: "spki",
      format: "der",
    });
    return createHash("sha256").update(spki).digest("base64");
  } catch {
    return "";
  }
}

function readCert(url: URL): Promise<ControlPlaneCert> {
  const port = url.port ? Number(url.port) : 443;
  return new Promise<ControlPlaneCert>((resolve) => {
    const sock = tlsConnect(
      {
        host: url.hostname,
        port,
        servername: url.hostname,
        rejectUnauthorized: false,
        timeout: 5_000,
      },
      () => {
        const cert = sock.getPeerCertificate();
        const authorized = sock.authorized;
        sock.end();
        const fingerprint = cert?.fingerprint256
          ? cert.fingerprint256.replace(/:/g, "").toLowerCase()
          : "";
        const pin = cert?.raw ? publicKeyPin(cert.raw) : "";
        resolve({ fingerprint, insecure: !!fingerprint && !authorized, pin });
      },
    );
    const nothing = { fingerprint: "", insecure: false, pin: "" };
    sock.on("error", () => resolve(nothing));
    sock.on("timeout", () => {
      sock.destroy();
      resolve(nothing);
    });
  });
}

export type BootstrapRejection =
  "unknown-token" | "expired-token" | "already-used" | "bad-csr";

export class BootstrapError extends Error {
  constructor(
    public readonly reason: BootstrapRejection,
    message: string,
  ) {
    super(message);
  }
}

export function findServerForToken(
  servers: Server[],
  rawToken: string,
): Server {
  const hash = sha256Hex(rawToken);
  return unspentBootstrap(servers.find((s) => s.bootstrap?.tokenHash === hash));
}

/** What an agent sends in place of its token: an HMAC of its CSR keyed by the token's hash, the only form stored here. */
export function bootstrapProof(tokenHash: string, csrPem: string): string {
  return signResponse(tokenHash, `deplo-bootstrap-csr\n${csrPem}`);
}

/** The server whose token proved this CSR: the token itself never crossed the wire. */
export function findServerForProof(
  servers: Server[],
  csrPem: string,
  proof: string,
): Server {
  return unspentBootstrap(
    servers.find(
      (s) =>
        !!s.bootstrap?.tokenHash &&
        macMatches(bootstrapProof(s.bootstrap.tokenHash, csrPem), proof),
    ),
  );
}

function unspentBootstrap(server: Server | undefined): Server {
  if (!server || !server.bootstrap) {
    throw new BootstrapError(
      "unknown-token",
      "bootstrap token is not recognised",
    );
  }
  if (server.bootstrap.usedAt) {
    throw new BootstrapError(
      "already-used",
      "bootstrap token has already been used",
    );
  }
  if (new Date(server.bootstrap.expiresAt).getTime() < Date.now()) {
    throw new BootstrapError("expired-token", "bootstrap token has expired");
  }
  return server;
}

export async function signBootstrapCsr(
  csrPem: string,
  dialHosts: string[],
): Promise<SignedAgentCert> {
  try {
    return await signAgentCsr(csrPem, dialHosts);
  } catch (e) {
    throw new BootstrapError(
      "bad-csr",
      e instanceof Error ? e.message : "could not sign agent CSR",
    );
  }
}

/** key is what the agent holds: the token's hash for one that proved it, the token for one that sent it. */
export function signResponse(key: string, body: string): string {
  return createHmac("sha256", key).update(body).digest("hex");
}

export function verifyResponse(
  key: string,
  body: string,
  mac: string,
): boolean {
  return macMatches(signResponse(key, body), mac);
}

function macMatches(expected: string, mac: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(mac);
  return a.length === b.length && timingSafeEqual(a, b);
}
