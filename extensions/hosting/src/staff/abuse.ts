import type { AbuseRow, IpAssignment } from "@deplocloud/sdk/manifest";
import { attempt } from "../shared/host";
import { logStaff } from "../shared/log";
import { type Fn, ok, refuse } from "../shared/types";
import { HISTORY_ROWS, type Owner, ownersOf } from "./ips";

/** Whose it was, with the names Deplo kept: null is what nobody knows. */
interface Who {
  teamId: string | null;
  teamName: string | null;
  appId: string | null;
  appName: string | null;
}
export interface Holder extends Who {
  owner: Owner;
  from: string;
  /** Null: it has the address still. */
  to: string | null;
  /** It had the address at the very time that was asked. */
  then: boolean;
}
export interface Lines extends Who {
  /** Null when the log does not say whose they are. */
  owner: Owner | null;
  /**
   * Why these lines accuse nobody: the App is not in the team it was sold to, or at the time of the
   * line another team held the address.
   */
  doubt: "moved" | "other_holder" | null;
  rows: AbuseRow[];
}
export interface AbuseFound {
  ip: string;
  at: string;
  from: string;
  to: string;
  port: number | null;
  host: string | null;
  searchedAt: string;
  /** Who had the address as its own in that time; the one that had it at `at` first. */
  holders: Holder[];
  /** False when the history could not be read as far as that time. */
  holdersKnown: boolean;
  /** The nearest to `at` first; the rows of each by time. */
  lines: Lines[];
  /** There are more lines than one search reads. */
  more: boolean;
  /** Names of servers. */
  unreachable: string[];
  incomplete: string[];
}

// What Deplo reads in one search. The SDK does not say when it stopped there.
const MOST_ROWS = 1000;
// Longer ones, a thousand times, do not fit in the 1 MB of an answer.
const MOST_PATH = 500;
// Of the 100 calls of a run.
const MOST_NAMES = 40;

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
  const host = input.host?.trim() ? cleanHost(input.host) : undefined;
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
  const [found, history] = await Promise.all([
    attempt("abuse.search", { ip, at, windowMinutes, port, host }),
    attempt("ip.history", { address: ip }),
  ]);
  if (found.code === "BAD_INPUT")
    return invalid("ip", "This is not an address of a server.");
  if (found.code)
    return found.code === "RATE_LIMITED"
      ? refuse("rate_limited", "deplo", "Too many searches. Wait a minute.")
      : refuse("unavailable", "deplo", "The search did not end. Try again.");

  const given = history.value ?? [];
  const oldest = given[given.length - 1];
  const during = given
    .filter(
      (a) => a.assignedAt <= to && (!a.releasedAt || a.releasedAt >= from),
    )
    .map((a) => ({ ...a, then: hadIt(a, at) }))
    .sort(
      (a, b) =>
        Number(b.then) - Number(a.then) ||
        (a.assignedAt < b.assignedAt ? -1 : 1),
    );
  const lines = found.value.matches
    .flatMap(({ teamId, appId, rows }) => {
      const own: AbuseRow[] = [];
      const others: AbuseRow[] = [];
      for (const row of rows) {
        // A visit does not say which address it came to.
        const holders =
          row.kind === "connection"
            ? during.filter((a) => hadIt(a, row.at))
            : [];
        const elsewhere =
          teamId !== null &&
          holders.length > 0 &&
          holders.every((h) => h.teamId !== teamId);
        (elsewhere ? others : own).push(
          row.kind === "visit" && row.path.length > MOST_PATH
            ? { ...row, path: `${row.path.slice(0, MOST_PATH)}…` }
            : row,
        );
      }
      return [
        { teamId, appId, doubt: null, rows: own },
        { teamId, appId, doubt: "other_holder" as const, rows: others },
      ];
    })
    .filter((l) => l.rows.length)
    .map((l) => ({
      ...l,
      rows: l.rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)),
      away: Math.min(...l.rows.map((r) => Math.abs(Date.parse(r.at) - time))),
    }))
    .sort((a, b) => a.away - b.away);

  // A search on visits alone finds nothing about who had the address.
  const holders = host && !port ? [] : during;
  const owners = await ownersOf([...holders, ...lines]);
  const names = await namesOf(given, lines);
  const servers =
    found.value.unreachable.length || found.value.incomplete.length
      ? ((await attempt("servers.capacity", {})).value ?? [])
      : [];
  const named = (id: string) =>
    servers.find((s) => s.serverId === id)?.name ?? id;
  return ok({
    ip,
    at,
    from,
    to,
    port: port ?? null,
    host: host ?? null,
    searchedAt: new Date().toISOString(),
    holders: holders.map((h, i) => ({
      teamId: h.teamId,
      teamName: h.teamName || null,
      appId: h.appId,
      appName: h.appName,
      owner: owners[i],
      from: h.assignedAt,
      to: h.releasedAt,
      then: h.then,
    })),
    // Older ones than the last 200 ended before the oldest of them began.
    holdersKnown:
      !history.code &&
      (given.length < HISTORY_ROWS || oldest.assignedAt <= from),
    lines: lines.map(({ teamId, appId, doubt, rows }, i) => {
      const owner = owners[holders.length + i];
      const nobody = teamId === null || doubt !== null;
      return {
        teamId,
        appId,
        ...names(teamId, appId, nobody ? null : owner),
        // The name of a team is often its customer's.
        ...(doubt || owner.moved ? { teamName: null } : {}),
        owner: nobody ? null : owner,
        doubt: owner.moved ? "moved" : doubt,
        rows,
      };
    }),
    more:
      found.value.matches.reduce((n, m) => n + m.rows.length, 0) >= MOST_ROWS,
    unreachable: found.value.unreachable.map(named),
    incomplete: found.value.incomplete.map(named),
  });
};

const hadIt = (a: IpAssignment, at: string) =>
  a.assignedAt <= at && (!a.releasedAt || a.releasedAt > at);

/** The names of a team and of its App: a deleted one keeps the name its assignment had. */
async function namesOf(
  given: IpAssignment[],
  lines: { teamId: string | null }[],
) {
  const ids = [...new Set(lines.flatMap((l) => l.teamId ?? []))];
  const teams = await Promise.all(
    ids
      .slice(0, MOST_NAMES)
      .map(async (teamId) => attempt("instance.teams.read", { teamId })),
  );
  const alive = teams.flatMap((t) => t.value ?? []);
  return (teamId: string | null, appId: string | null, owner: Owner | null) => {
    const team = alive.find((t) => t.id === teamId);
    const kept = given.find((a) => a.teamId === teamId);
    return {
      teamName: team?.name || kept?.teamName || null,
      appName: appId
        ? (team?.apps?.find((a) => a.id === appId)?.name ??
          given.find((a) => a.appId === appId)?.appName ??
          owner?.service?.app_name ??
          null)
        : null,
    };
  };
}

export const functions = { "abuse.search": search };
