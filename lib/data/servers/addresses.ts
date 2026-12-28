import "server-only";

import {
  instanceAddresses,
  instanceHost,
  isDeploHostServer,
  isLoopbackIp,
  isPrivateIpv4,
  isWildcardIp,
} from "../../deploy/domains";
import { parseHostAddress, type HostKind } from "../../host-address";
import { resolveHostIpv4, resolveHostIpv6 } from "../domains/dns-resolve";
import type { AddressFamily, Server } from "../../types/server";

// v6Known: the agent listed every IPv6 the host has, so an AAAA outside `v6` points somewhere else.
export interface ServerAddresses {
  v4: string[];
  v6: string[];
  v6Known: boolean;
  /** What it goes out from, one per kind: private when it is behind NAT. */
  usual: string[];
}

export type AddressedServer = Pick<Server, "id" | "ip" | "host" | "agent"> &
  Partial<
    Pick<
      Server,
      | "generatedAddressFamily"
      | "preferredAddress"
      | "deploHost"
      | "connectedFrom"
      | "behindRouter"
    >
  >;

interface AgentAddresses {
  all: string[];
  usual: string[];
}

// null when the agent cannot say: unreachable, or too old to report its addresses.
async function askAgent(serverId: string): Promise<AgentAddresses | null> {
  const [{ connectAgent }, { HEALTH_HELLO_TIMEOUT_MS }, caps] =
    await Promise.all([
      import("../../infra/agent-client/connect"),
      import("../../infra/agent-client/deadlines"),
      import("../../infra/agent-client/hello-capabilities"),
    ]);
  try {
    const conn = await connectAgent(serverId);
    try {
      const hello = await conn.hello(HEALTH_HELLO_TIMEOUT_MS);
      return hello.capabilities?.includes(caps.HOST_ADDRESSES_CAPABILITY)
        ? { all: hello.publicAddresses ?? [], usual: usualAddresses(hello) }
        : null;
    } finally {
      conn.close();
    }
  } catch {
    return null;
  }
}

let agentAddresses = askAgent;

export function __setAgentAddressesForTest(
  fn: (serverId: string) => Promise<string[] | null>,
  outgoingAddresses?: string[],
): void {
  agentAddresses = async (serverId) => {
    const all = await fn(serverId);
    return (
      all && {
        all,
        usual: usualAddresses({ publicAddresses: all, outgoingAddresses }),
      }
    );
  };
}

export function __resetAgentAddressesForTest(): void {
  agentAddresses = askAgent;
}

function onDeploHost(server: AddressedServer | null | undefined): boolean {
  const literal = parseHostAddress(server?.ip);
  return (
    !server ||
    literal?.host === "localhost" ||
    (!!literal && isLoopbackIp(literal.host)) ||
    isDeploHostServer(server)
  );
}

function ofFamily(a: ServerAddresses, family: AddressFamily): string[] {
  return family === "ipv6" ? a.v6.filter(isWildcardIp) : a.v4;
}

// The chosen kind first, then the other: a name on the wrong kind still beats no name at all.
function pickAddress(
  a: ServerAddresses,
  family: AddressFamily | null,
): string | null {
  const first = family ?? "ipv4";
  const other = first === "ipv4" ? "ipv6" : "ipv4";
  return ofFamily(a, first)[0] ?? ofFamily(a, other)[0] ?? null;
}

// The address a generated name embeds. Null when the server's is unknown: never another machine's address.
export async function serverWildcardIp(
  server: AddressedServer | null | undefined,
): Promise<string | null> {
  // Typed by an admin under Generated domains: used as it is.
  if (server?.preferredAddress) return server.preferredAddress;
  const family = server?.generatedAddressFamily ?? null;
  const deploHost = onDeploHost(server);
  // Automatic on the Deplo host is the kind the installer chose. Its address is the row's once
  // Settings moved it: DEPLO_SERVER_IP stays where the installer saw the machine.
  const kind =
    family ??
    (deploHost ? (parseHostAddress(instanceHost())?.kind ?? "ipv4") : "ipv4");
  const literal = parseHostAddress(server?.ip);
  if (
    literal &&
    literal.kind === kind &&
    isWildcardIp(literal.host) &&
    !isLoopbackIp(literal.host)
  )
    return literal.host;
  if (deploHost && !family) return instanceHost();
  if (deploHost) {
    const own = instanceAddresses();
    const chosen = family === "ipv6" ? own.v6 : own.v4;
    if (chosen) return chosen;
    return server
      ? (pickAddress(await serverAddresses(server), family) ?? instanceHost())
      : instanceHost();
  }
  const named = await serverAddresses(server!, { askAgent: false });
  const quick = ofFamily(named, family ?? "ipv4")[0];
  if (quick) return quick;
  const live = await serverDnsAddresses(server!);
  return pickAddress(live, family) ?? sameNetworkAddress(server!, live.usual);
}

// A private address Deplo sees it link from, and it goes out from: no router in between, so a name there answers.
function sameNetworkAddress(
  server: AddressedServer,
  usual: readonly string[],
): string | null {
  const from = parseHostAddress(server.connectedFrom)?.host;
  return from && isPrivateIpv4(from) && usual.includes(from) ? from : null;
}

// What the server could be reached at for each kind, and the one its generated names use today.
export async function serverAddressChoices(server: AddressedServer): Promise<{
  ipv4: string | null;
  ipv6: string | null;
  inUse: string | null;
}> {
  const [live, inUse] = await Promise.all([
    serverAddresses(server),
    serverWildcardIp(server),
  ]);
  const found = (kind: HostKind) =>
    !server.preferredAddress && parseHostAddress(inUse)?.kind === kind
      ? inUse
      : null;
  return {
    ipv4: live.v4[0] ?? found("ipv4"),
    ipv6: live.v6.find(isWildcardIp) ?? found("ipv6"),
    inUse,
  };
}

/** The addresses a server goes out from; an agent before 1.0.0-rc.3 only lists them first, and none behind NAT. */
export function usualAddresses(hello: {
  publicAddresses?: string[];
  outgoingAddresses?: string[];
}): string[] {
  const from = hello.outgoingAddresses?.length
    ? hello.outgoingAddresses
    : (hello.publicAddresses ?? []);
  return (["ipv4", "ipv6"] as const).flatMap(
    (kind) =>
      from.map((a) => parseHostAddress(a)).find((p) => p?.kind === kind)
        ?.host ?? [],
  );
}

// Read live, never stored: the address it was added at, its name's A/AAAA records, and its agent's own list.
export async function serverAddresses(
  server: AddressedServer | null | undefined,
  opts: { askAgent?: boolean } = {},
): Promise<ServerAddresses> {
  const v4 = new Set<string>();
  const v6 = new Set<string>();
  // 192.0.0.0/24 is deplo-clat's IPv4 on an IPv6-only host: nobody reaches the server there.
  const add = (raw: string) => {
    const p = parseHostAddress(raw);
    if (
      p?.kind === "ipv4" &&
      !isLoopbackIp(p.host) &&
      !p.host.startsWith("192.0.0.")
    )
      v4.add(p.host);
    if (p?.kind === "ipv6" && p.host !== "::1") v6.add(p.host);
  };
  let v6Known = false;
  const addInstance = () => {
    const own = instanceAddresses();
    for (const a of [instanceHost(), own.v4, own.v6]) if (a) add(a);
  };
  if (!server) {
    addInstance();
    return { v4: [...v4], v6: [...v6], v6Known, usual: [] };
  }
  const names = new Set<string>();
  let loopback = false;
  for (const raw of [server.ip, server.host]) {
    const p = parseHostAddress(raw);
    if (p?.host === "localhost" || (p?.kind === "ipv4" && isLoopbackIp(p.host)))
      loopback = true;
    else if (p?.kind === "hostname") names.add(p.host);
    else if (raw) add(raw);
  }
  const [answers, reported] = await Promise.all([
    Promise.all(
      [...names].map(async (n) => [
        ...(await resolveHostIpv4(n)),
        ...(await resolveHostIpv6(n)),
      ]),
    ),
    server.agent?.certFingerprint && opts.askAgent !== false
      ? agentAddresses(server.id)
      : null,
  ]);
  answers.flat().forEach(add);
  if (reported) {
    v6Known = true;
    reported.all.forEach(add);
  }
  // A loopback address can only mean the machine Deplo itself runs on.
  if (loopback || isDeploHostServer(server)) addInstance();
  return {
    v4: [...v4],
    v6: [...v6],
    v6Known,
    usual: reported?.usual ?? [],
  };
}

const isPublicAddress = (host: string) =>
  isWildcardIp(host) &&
  !isPrivateIpv4(host) &&
  !isLoopbackIp(host) &&
  !host.startsWith("192.0.0.");

/** What replaces a stored public address the agent no longer has; null while it stands, as a name or a private one does. */
export function replacementFor(
  stored: string,
  reported: readonly string[],
): string | null {
  const was = parseHostAddress(stored);
  if (!was || !isPublicAddress(was.host)) return null;
  const same = reported.filter(
    (a) => isPublicAddress(a) && parseHostAddress(a)?.kind === was.kind,
  );
  return same.includes(was.host) ? null : (same[0] ?? null);
}

/** Where DNS for its Apps may point: the address an admin typed, then the public ones, else its router's; the rest last. */
export async function serverDnsAddresses(
  server: AddressedServer | null | undefined,
): Promise<ServerAddresses> {
  const own = await serverAddresses(server);
  const all = [server?.preferredAddress, ...own.v4, ...own.v6].flatMap(
    (a) => parseHostAddress(a) ?? [],
  );
  const open = all.filter((p) => isPublicAddress(p.host));
  if (open.length === 0 && server?.behindRouter) {
    const router = parseHostAddress(server.connectedFrom);
    if (router && isPublicAddress(router.host)) open.push(router);
  }
  const typed = server?.preferredAddress ? all.slice(0, 1) : [];
  const of = (kind: HostKind) => [
    ...new Set(
      [...typed, ...open, ...all]
        .filter((p) => p.kind === kind)
        .map((p) => p.host),
    ),
  ];
  return { ...own, v4: of("ipv4"), v6: of("ipv6") };
}
