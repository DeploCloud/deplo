import "server-only";

import {
  isDeploHostServer,
  isLoopbackIp,
  isPrivateTemporaryAddress,
  runsInContainer,
} from "../../deploy/domains";
import { LINK_PORT } from "../../infra/agent-link/protocol";
import { publicBaseUrl, PUBLIC_URL_PLACEHOLDER } from "../../public-url";
import { instancePublicBaseUrl } from "../instance-settings/settings-store";
import { userError, type UserError } from "../../i18n/user-error";

type ServerAddress = { deploHost?: boolean };

/** Where a server's agent calls home: the panel's own server over loopback, before the proxy's ports are Deplo's. */
export async function bootstrapBaseUrl(server: ServerAddress): Promise<string> {
  if (!isDeploHostServer(server)) return instancePublicBaseUrl();
  return `http://127.0.0.1:${panelHostPort()}`;
}

/**
 * Where a server's agent downloads its update from; null when it can't be Deplo: no certificate is ever issued for a
 * temporary address on a private network, so an agent refuses it.
 */
export function agentDownloadBase(server: ServerAddress): string | null {
  if (isDeploHostServer(server)) return `http://127.0.0.1:${panelHostPort()}`;
  const base = publicBaseUrl();
  return base && isPrivateTemporaryAddress(new URL(base).hostname)
    ? null
    : base;
}

/** The port the panel answers on at its own machine's loopback. */
export function panelHostPort(): number {
  return hostPort(process.env.DEPLO_PANEL_PORT, 3000);
}

/** Where a server's agent links (ADR-0040): the panel's own machine over loopback, never through its public address. */
export async function agentLinkUrl(
  server: ServerAddress,
  h?: Headers,
): Promise<string> {
  if (!linksOverLoopback(server)) return instancePublicBaseUrl(h);
  return `http://127.0.0.1:${loopbackLinkPort()}`;
}

/** The panel's public name as a person reads it: no scheme, no port, never loopback; null while it has none. */
export async function panelHostname(): Promise<string | null> {
  const url = await instancePublicBaseUrl(new Headers());
  if (url === PUBLIC_URL_PLACEHOLDER) return null;
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  return host === "localhost" || isLoopbackIp(host) ? null : host;
}

/** What a server that hasn't connected to Deplo yet is told to check. */
export async function unlinkedServerError(): Promise<UserError> {
  const host = await panelHostname().catch(() => null);
  return host
    ? userError("servers.agent.cantReachDeploAt", { host })
    : userError("servers.agent.cantReachDeplo");
}

/** Only a server provably on the panel's machine, and only while a port there reaches the door. */
export function linksOverLoopback(server: ServerAddress): boolean {
  return loopbackLinkPort() !== null && isDeploHostServer(server);
}

// The installer names the port it published; a container that names none published none.
function loopbackLinkPort(): number | null {
  const port = Number(process.env.DEPLO_LINK_PORT?.trim());
  if (Number.isInteger(port) && port > 0) return port;
  return runsInContainer() ? null : LINK_PORT;
}

// The installer names the host ports it published; a bare process listens on its own.
function hostPort(raw: string | undefined, fallback: number): number {
  const port = Number(raw?.trim());
  return Number.isInteger(port) && port > 0 ? port : fallback;
}
