import type {
  AbuseMatch,
  AbuseResult,
  AbuseRow,
} from "@deplocloud/sdk/manifest";
import { attempt } from "../shared/host";
import { logStaff } from "../shared/log";
import { type Fn, ok, refuse } from "../shared/types";
import { type Owner, ownersOf } from "./ips";

/** Why nobody is named: neither the log nor the dates prove who it was. */
export type Doubt =
  /** The service, or the customer, came later. */
  | "before"
  /** The log names only the App or the domain: this is who has it today. */
  | "today"
  /** Somebody else had the address then. */
  | "other_holder"
  /** They left from an address the log does not tell. */
  | "address_unknown"
  /** The search stopped before the time asked: who did it may not have been read. */
  | "cut"
  /** It had the address, and no line is of its own. */
  | "no_lines";

/** Whose some lines are, or who had the address with no line at all. */
export interface Found extends Omit<
  AbuseMatch,
  "nowTeamId" | "ownerToday" | "name"
> {
  /** The App's name, or the database's. */
  appName: string | null;
  /** Null for a shared address, else whether it was theirs at the very time asked. */
  then: boolean | null;
  doubt: Doubt | null;
  /** Null when there is a doubt too: `service` then says only what to check. */
  customer: Owner["customer"];
  service: Owner["service"];
  /** We sold something to this team. */
  sold: boolean;
  /** When the service began, or the customer. */
  began: string | null;
  /** Who had the address when somebody else's lines were written. */
  holders: string[];
}
type Servers = "incomplete" | "lost" | "trimmed" | "unseen" | "addedLater";
export interface AbuseFound extends Record<Servers, string[]> {
  ip: string;
  at: string;
  from: string;
  to: string;
  port: number | null;
  host: string | null;
  searchedAt: string;
  /** Who had the address at that time first. */
  found: Found[];
  /** How many servers have the address, or had it. */
  searched: number;
  unreachable: Pick<
    AbuseResult["unreachable"][number],
    "serverName" | "reason"
  >[];
  /** False when Deplo does not remember who had the address so long ago. */
  holdersKnown: boolean;
  /** There are more lines than these, which are the nearest. */
  more: boolean;
  /** It stopped before the time asked. */
  cut: boolean;
  /** What the person who asks may open. */
  may: { services: boolean; customers: boolean };
}

// A visitor writes these, as long as it likes.
const LONGEST = { path: 500, host: 253, method: 32 };
// An answer over 1 MB is refused, and whoever asked would see nothing.
const MOST_LETTERS = 900_000;
const MONTHS_KEPT = 24;

const V4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const cleanIp = (raw: unknown): string | null => {
  const ip = String(raw ?? "")
    .trim()
    .replace(/^::ffff:(?=\d+\.)/i, "");
  return V4.test(ip) || (/^[0-9a-f:.]{2,45}$/i.test(ip) && ip.includes(":"))
    ? ip
    : null;
};
/** From a whole link too: people paste what the report says. */
const cleanHost = (raw: string): string | null => {
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
  return host.length <= 253 && /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(host)
    ? host
    : null;
};

const search: Fn<
  {
    ip: string;
    at: string;
    windowMinutes: number;
    port?: number;
    host?: string;
  },
  AbuseFound
> = async (input, who) => {
  const invalid = (field: string, message: string) =>
    refuse("invalid_value", "provider", message, { field });
  const { windowMinutes, port } = input;
  const ip = cleanIp(input.ip);
  if (!ip) return invalid("ip", "This is not an IP address.");
  const time = Date.parse(input.at);
  if (!(time <= Date.now()))
    return invalid("at", "Give a date and an hour in the past.");
  if (
    !Number.isInteger(windowMinutes) ||
    windowMinutes < 1 ||
    windowMinutes > 1440
  )
    return invalid("windowMinutes", "Give from 1 to 1440 minutes.");
  if (
    port !== undefined &&
    !(Number.isInteger(port) && port >= 1 && port <= 65_535)
  )
    return invalid("port", "Give a port from 1 to 65535.");
  const host =
    input.host === undefined ? undefined : cleanHost(String(input.host));
  if (host === null) return invalid("host", "This is not a domain.");

  const at = new Date(time).toISOString();
  const from = new Date(time - windowMinutes * 60_000).toISOString();
  const to = new Date(time + windowMinutes * 60_000).toISOString();
  // Before the search, so one that dies half way is written too.
  await logStaff(
    who,
    "abuse.search",
    ip,
    [at, `${windowMinutes} minutes around`, port && `port ${port}`, host]
      .filter(Boolean)
      .join(", "),
  );
  const got = await attempt("abuse.search", {
    ip,
    at,
    windowMinutes,
    port,
    host,
  });
  if (got.code === "BAD_INPUT")
    return host
      ? refuse("invalid_request", "provider", got.message)
      : invalid("ip", "This is not an address of a server.");
  if (got.code)
    return got.code === "RATE_LIMITED"
      ? refuse("rate_limited", "deplo", "Too many searches. Wait a minute.")
      : refuse("unavailable", "deplo", "The search did not end. Try again.");

  const { matches, searched, truncated, unreachable, ...rest } = got.value;
  const cut = truncated && !reached(matches, searched, time);
  const owners = await ownersOf(matches);
  const found = matches.flatMap((m, i) =>
    parted(m, owners[i], matches, time, cut),
  );
  const { kept, less } = nearest(found, time);
  const may = (name: string) =>
    !!who?.permissions.includes(`ext.hosting.${name}`);
  const names = (servers: { serverName: string }[]) =>
    servers.map((s) => s.serverName);
  const oldest = new Date();
  oldest.setUTCMonth(oldest.getUTCMonth() - MONTHS_KEPT);
  return ok({
    ip,
    at,
    from,
    to,
    port: port ?? null,
    host: host ?? null,
    searchedAt: new Date().toISOString(),
    found: kept,
    searched,
    unreachable: unreachable.map(({ serverName, reason }) => ({
      serverName,
      reason,
    })),
    incomplete: names(rest.incomplete),
    lost: names(rest.lost),
    trimmed: names(rest.trimmed),
    unseen: names(rest.unseen),
    addedLater: names(rest.addedLater),
    // Visits say nothing of who had the address.
    holdersKnown: Boolean(host && !port) || Date.parse(from) >= +oldest,
    more: truncated || less,
    cut,
    may: { services: may("view_services"), customers: may("view_customers") },
  });
};

/** Whether a search that was cut read past the time asked on each server: Deplo reads from just before it on. */
function reached(matches: AbuseMatch[], searched: number, time: number) {
  const last = new Map<string, number>();
  for (const r of matches.flatMap((m) => m.rows))
    last.set(
      r.serverName,
      Math.max(last.get(r.serverName) ?? 0, Date.parse(r.at)),
    );
  return (
    last.size >= searched &&
    [...last.values()].every((latest) => latest >= time + 1000)
  );
}

const covers = (m: AbuseMatch, time: number) =>
  m.since !== null &&
  Date.parse(m.since) <= time &&
  (m.until === null || Date.parse(m.until) > time);

/** One match in as many parts as there are reasons to doubt it. */
function parted(
  m: AbuseMatch,
  { customer, service }: Owner,
  all: AbuseMatch[],
  time: number,
  cut: boolean,
): Found[] {
  const own = m.address === "own";
  const then = own ? covers(m, time) : null;
  const began = service?.created_at ?? customer?.created_at ?? null;
  const doubtOf = (at: number, visit: boolean): Doubt | null => {
    if (m.teamId === null) return null;
    if (began !== null && at < Date.parse(began)) return "before";
    if (m.ownerToday || visit) return "today";
    if (m.address === "other") return "other_holder";
    if (m.address === null) return "address_unknown";
    if (cut) return "cut";
    return m.rows.length ? null : "no_lines";
  };
  const parts = new Map<Doubt | null, AbuseRow[]>();
  for (const row of m.rows) {
    const doubt = doubtOf(Date.parse(row.at), row.kind === "visit");
    parts.set(doubt, [...(parts.get(doubt) ?? []), row]);
  }
  if (!m.rows.length) {
    // The moment it had the address that is nearest to the time asked.
    const ended = m.until !== null && Date.parse(m.until) <= time;
    parts.set(
      doubtOf(
        then ? time : Date.parse((ended ? m.until : m.since) ?? ""),
        false,
      ),
      [],
    );
  }
  return [...parts].map(([doubt, rows]) => ({
    teamId: m.teamId,
    teamName: m.teamName,
    nowTeamName: m.nowTeamName,
    appId: m.appId,
    appName: m.name,
    address: m.address,
    since: m.since,
    until: m.until,
    then,
    doubt,
    customer: doubt ? null : customer,
    service,
    sold: customer !== null,
    began: doubt === "before" ? began : null,
    holders:
      doubt === "other_holder"
        ? all
            .filter(
              (h) =>
                h.address === "own" &&
                rows.some((r) => covers(h, Date.parse(r.at))),
            )
            .map((h) =>
              [h.teamName ?? h.teamId, h.name && `(${h.name})`]
                .filter(Boolean)
                .join(" "),
            )
        : [],
    rows,
  }));
}

/** The rows nearest to the time, as many as fit in an answer. */
function nearest(found: Found[], time: number) {
  let left =
    MOST_LETTERS -
    JSON.stringify(found.map((f) => ({ ...f, rows: [] }))).length;
  const keep = new Set<AbuseRow>();
  const away = (r: AbuseRow) => Math.abs(Date.parse(r.at) - time);
  const rows = found.flatMap((f) => (f.rows = f.rows.map(shorter)));
  for (const r of [...rows].sort((a, b) => away(a) - away(b))) {
    left -= JSON.stringify(r).length + 1;
    if (left < 0) break;
    keep.add(r);
  }
  return {
    less: keep.size < rows.length,
    kept: found.flatMap((f) => {
      const near = f.rows.filter((r) => keep.has(r));
      return near.length || !f.rows.length ? [{ ...f, rows: near }] : [];
    }),
  };
}

function shorter(r: AbuseRow): AbuseRow {
  if (r.kind === "connection") return r;
  const cutTo = (text: string, most: number) =>
    text.length > most ? `${text.slice(0, most)}...` : text;
  return {
    ...r,
    path: cutTo(r.path, LONGEST.path),
    host: cutTo(r.host, LONGEST.host),
    method: cutTo(r.method, LONGEST.method),
  };
}

export const functions = { "abuse.search": search };
