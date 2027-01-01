import "server-only";

import { lookup } from "node:dns/promises";
import { Agent as HttpsAgent } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { networkInterfaces } from "node:os";
import { domainToASCII } from "node:url";

import { Agent, buildConnector, fetch as undiciFetch } from "undici";
import undiciPackage from "undici/package.json";

import type { Locale } from "./i18n/locales";
import { translateError, userError } from "./i18n/user-error";

// What the refused address is, at the start of the sentence: a person's own words, or a label in their language.
type AddressLabel = string | ((locale: Locale) => string);
type LabelKey =
  | "address"
  | "repository"
  | "smtpHost"
  | "discord"
  | "slack"
  | "webhook"
  | "msteams";

export const addressLabel =
  (key: LabelKey): AddressLabel =>
  (locale) =>
    translateError(locale, `domains.address.labels.${key}`);

let dnsLookup: (host: string) => Promise<{ address: string }[]> = (host) =>
  lookup(host, { all: true });

export function __setDnsLookupForTest(
  fn: (host: string) => Promise<{ address: string }[]>,
): void {
  dnsLookup = fn;
}

export function __resetDnsLookupForTest(): void {
  dnsLookup = (host) => lookup(host, { all: true });
}

export async function assertSafeOutboundUrl(
  raw: string,
  label: AddressLabel,
  opts?: { allowHttp?: boolean },
): Promise<void> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw userError("domains.address.invalidUrl", { label });
  }
  if (
    url.protocol !== "https:" &&
    !(opts?.allowHttp && url.protocol === "http:")
  )
    throw userError("domains.address.scheme", {
      label,
      scheme: opts?.allowHttp ? "http(s)" : "https",
    });
  await assertSafeOutboundHost(url.hostname.replace(/^\[|\]$/g, ""), label);
}

// Answers the address it judged, so a caller can dial that one instead of resolving again.
export async function assertSafeOutboundHost(
  raw: string,
  label: AddressLabel,
): Promise<string> {
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, "$1");
  const refuseError = () => userError("domains.address.internal", { label });
  const refuse = (): never => {
    throw refuseError();
  };
  if (isInternalHost(host)) refuse();
  if (isIP(host) === 6) {
    const bare = host.split("%")[0];
    let canon: string | null = null;
    try {
      canon = new URL(`http://[${bare}]/`).hostname
        .replace(/^\[|\]$/g, "")
        .toLowerCase();
    } catch {
      canon = null;
    }
    if (canon === null) throw refuseError();
    if (isInternalHost(canon)) refuse();
    return canon;
  }
  if (isIP(host) === 4) return host;
  const ascii = domainToASCII(host);
  if (!ascii) throw userError("domains.address.invalidHost", { label });
  if (isIP(ascii) === 4) {
    if (isInternalHost(ascii)) refuse();
    return ascii;
  }
  let addresses: { address: string }[];
  try {
    addresses = await dnsLookup(ascii);
  } catch {
    throw userError("domains.address.unresolved", { label });
  }
  if (addresses.some((a) => isInternalHost(a.address.toLowerCase()))) refuse();
  if (!addresses[0]) throw userError("domains.address.unresolved", { label });
  return addresses[0].address;
}

// The check above runs before the request; these run where the socket opens, so a name cannot answer
// a public address to the check and an internal one to the dial.
type Refuses = (address: string) => boolean;

const guardedLookup =
  (refuses: Refuses): LookupFunction =>
  (host, opts, cb) => {
    const answer = cb as (
      err: Error | null,
      address: string | { address: string; family: number }[],
      family?: number,
    ) => void;
    const family =
      opts.family === "IPv4" ? 4 : opts.family === "IPv6" ? 6 : opts.family;
    dnsLookup(host).then(
      (found) => {
        const all = found
          .map((a) => ({ address: a.address, family: isIP(a.address) }))
          .filter((a) => !family || a.family === family);
        if (all.length === 0 || all.some((a) => refuses(a.address)))
          return answer(
            userError("domains.address.internal", { label: host }),
            "",
          );
        if (opts.all) answer(null, all);
        else answer(null, all[0].address, all[0].family);
      },
      (e: Error) => answer(e, ""),
    );
  };

function guardedDispatcher(refuses: Refuses): Agent {
  const connect = buildConnector({ lookup: guardedLookup(refuses) });
  return new Agent({
    connect: (opts, cb) => {
      // A literal address skips the lookup, so it is judged here.
      const host = opts.hostname.replace(/^\[|\]$/g, "").toLowerCase();
      if (isIP(host) && refuses(host))
        return cb(userError("domains.address.internal", { label: host }), null);
      connect(opts, cb);
    },
  });
}

/** For `fetch`: an address someone typed, dialed only where it is public, redirects included. */
export const publicOnlyDispatcher = guardedDispatcher(isInternalHost);

/** The same rule for a client that takes a node:https agent. */
export const publicOnlyHttpsAgent = new HttpsAgent({
  lookup: guardedLookup(isInternalHost),
});

// What stays closed even where an admin allowed a private address: this machine and its link.
const NEVER = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["224.0.0.0", 3],
] as const)
  NEVER.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 127],
  ["fe80::", 9],
  ["ff00::", 8],
] as const)
  NEVER.addSubnet(net, bits, "ipv6");

/** Whether an address is this machine, its link, or a network this process sits on: its own containers. */
export function isOwnNetwork(address: string): boolean {
  const own = new BlockList();
  // Read on each dial: Docker can attach the panel to another network while it runs.
  for (const i of Object.values(networkInterfaces()).flat())
    if (i?.cidr) {
      const [net, bits] = i.cidr.split("/");
      own.addSubnet(net, Number(bits), i.family === "IPv6" ? "ipv6" : "ipv4");
    }
  const inside = (a: string) => {
    const family = isIP(a) === 6 ? "ipv6" : "ipv4";
    return NEVER.check(a, family) || own.check(a, family);
  };
  if (!isIP(address)) return true;
  if (isIP(address) === 4) return inside(address);
  const bare = address.split("%")[0];
  const n = expandV6(bare);
  const v4 = n && embeddedV4(n);
  return !n || inside(bare) || (v4 !== null && inside(v4));
}

const privateDispatcher = guardedDispatcher(isOwnNetwork);

// Node's own fetch takes an Agent only from the undici major it bundles; otherwise use the package's.
const nodeFetchTakesAgent =
  process.versions.undici?.split(".")[0] ===
  undiciPackage.version.split(".")[0];

/** `privateToo`: an admin allowed this address to be private; the panel's own networks stay closed. */
export function fetchPublic(
  input: string | URL,
  init: RequestInit = {},
  { privateToo = false } = {},
): Promise<Response> {
  const dial = nodeFetchTakesAgent
    ? fetch
    : (undiciFetch as unknown as typeof fetch);
  return dial(input, {
    ...init,
    dispatcher: privateToo ? privateDispatcher : publicOnlyDispatcher,
  } as RequestInit);
}

function isInternalHost(host: string): boolean {
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && Number(v4[3]) === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (host.includes(":")) {
    const n = expandV6(host);
    if (!n) return true;
    if (n.slice(0, 7).every((v) => v === 0) && n[7] <= 1) return true;
    if ((n[0] & 0xff80) === 0xfe80) return true;
    if ((n[0] & 0xfe00) === 0xfc00) return true;
    if ((n[0] & 0xff00) === 0xff00) return true;
    const v4 = embeddedV4(n);
    return v4 !== null && isInternalHost(v4);
  }
  return false;
}

function expandV6(host: string): number[] | null {
  const bare = host.split("%")[0];
  const dotted = /^(.*):(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(bare);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(2).map(Number);
    return expandV6(
      `${dotted[1]}:${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`,
    );
  }
  const halves = bare.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const groups =
    halves.length === 2
      ? [
          ...head,
          ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"),
          ...tail,
        ]
      : head;
  if (groups.length !== 8) return null;
  const n = groups.map((g) =>
    /^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN,
  );
  return n.some(Number.isNaN) ? null : n;
}

function embeddedV4(n: number[]): string | null {
  const v4 = (hi: number, lo: number) =>
    `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  const zeroTo = (k: number) => n.slice(0, k).every((v) => v === 0);
  if (zeroTo(5) && n[5] === 0xffff) return v4(n[6], n[7]);
  if (zeroTo(6) || (zeroTo(4) && n[4] === 0xffff && n[5] === 0))
    return v4(n[6], n[7]);
  if (n[0] === 0x64 && n[1] === 0xff9b && (n[2] === 0 || n[2] === 1))
    return v4(n[6], n[7]);
  if (n[0] === 0x2002) return v4(n[1], n[2]);
  if (n[0] === 0x2001 && n[1] === 0) return v4(n[6] ^ 0xffff, n[7] ^ 0xffff);
  return null;
}
