import type { ServerCapacity } from "@deplocloud/sdk/manifest";
import { call } from "../shared/host";
import { all } from "../shared/store";
import {
  type CustomerRow,
  ok,
  type Result,
  refuse,
  type ServiceRow,
  type Sold,
} from "../shared/types";
import { isFree, mustList } from "./ips";
import { allTeams, askAgain, dataOf } from "./run";

export interface Room {
  serverId: string;
  /** The free dedicated addresses to take there; none for a shared one. */
  addresses: string[];
}
/** The App a single app installs. */
export interface TemplateRef {
  slug: string;
  variant: string | null;
}
export interface Need {
  cpu: number;
  memory: number;
  disk: number;
}
type Plan = Pick<Sold, "cpu_millis" | "memory_mb" | "disk_gb">;

/** Reading ten pools is all a request has time for. */
const SERVERS_TRIED = 10;

export const needOf = (s: Plan): Need => ({
  cpu: s.cpu_millis ?? 0,
  memory: s.memory_mb ?? 0,
  disk: s.disk_gb ?? 0,
});
export const noRoom = (message: string) =>
  refuse("no_capacity", "provider", message);

/** The services whose work is not over: they hold room, and addresses, that Deplo does not count yet. */
export const inProgress = (): Promise<ServiceRow[]> =>
  all("services", { job: { ne: null } });

/** The Managed services with nothing in their team: Deplo counts a plan only where an App, a database or an IP is. */
export async function emptyManaged(): Promise<ServiceRow[]> {
  // shortcut: the first 1000, as every list here; read by pages the day a provider has more.
  const managed = (
    await all("services", {
      mode: "managed",
      ip_kind: "shared",
      ready_at: { ne: null },
      deleted_at: null,
    })
  ).filter((s) => s.job !== "create" && s.job !== "cleanup");
  if (!managed.length) return [];
  const empty = new Set(
    (await allTeams())
      .filter((t) => !t.appCount && !t.databaseCount)
      .map((t) => t.id),
  );
  // An IP staff gave by hand counts for Deplo as well.
  const given = await all("service_ips", {
    kind: "dedicated",
    given_by: { ne: null },
  });
  return managed.filter(
    (s) =>
      s.team_id &&
      empty.has(s.team_id) &&
      !given.some((g) => g.service_id === s.id),
  );
}

function reserved(
  serverId: string,
  busy: ServiceRow[],
  empty: ServiceRow[],
): Need {
  const sum = { cpu: 0, memory: 0, disk: 0 };
  for (const s of busy) {
    const data = dataOf(s);
    const arriving = s.step === "target" || s.step === "app";
    const need =
      s.job === "create" && s.server_id === serverId
        ? s.app_id || data.counted
          ? null
          : needOf(s)
        : s.job === "move" && data.to === serverId && arriving
          ? data.need
          : null;
    sum.cpu += need?.cpu ?? 0;
    sum.memory += need?.memory ?? 0;
    sum.disk += need?.disk ?? 0;
  }
  for (const s of empty)
    if (s.server_id === serverId) {
      const need = needOf(s);
      sum.cpu += need.cpu;
      sum.memory += need.memory;
      sum.disk += need.disk;
    }
  return sum;
}

/** Whether a server takes that much more, with what is on its way there counted. */
export function fits(
  { serverId, room }: ServerCapacity,
  need: Need,
  busy: ServiceRow[],
  empty: ServiceRow[],
): boolean {
  if (need.cpu <= 0 && need.memory <= 0 && need.disk <= 0) return true;
  if (!room) return false;
  const gone = reserved(serverId, busy, empty);
  const has = (left: number, taken: number, more: number) =>
    more <= 0 || left - taken >= more;
  return (
    has(room.cpuMillis, gone.cpu, need.cpu) &&
    has(room.memoryMb, gone.memory, need.memory) &&
    has(room.diskGb, gone.disk, need.disk)
  );
}

/** A server Deplo would refuse: off, or one whose containers share the host's users. */
export const sellsOn = (s: ServerCapacity) =>
  s.online && (s.sharedUserIds !== true || s.accepted);

/**
 * The free addresses for `count` more, or null when they are not enough. A shared kind needs a shared one.
 * It throws when the pool has enough and the server did not say which of them it has.
 */
export async function addressesOn(
  serverId: string,
  kind: Sold["ip_kind"],
  count: number,
  busy: ServiceRow[],
): Promise<string[] | null> {
  const pool = await call("ip.pool.read", { serverId });
  if (kind === "shared") {
    const shared = pool.filter((p) => p.kind === "shared");
    if (shared.some((p) => p.onServer)) return [];
    if (shared.length) mustList(pool);
    return null;
  }
  const waiting = busy.filter(
    (s) =>
      s.ip_kind === "dedicated" &&
      s.job !== "cleanup" &&
      (s.job === "move" ? dataOf(s).to : s.server_id) === serverId,
  );
  let promised = 0;
  if (waiting.length) {
    const given = await all("service_ips", { server_id: serverId });
    for (const s of waiting)
      promised += Math.max(
        0,
        s.ip_count -
          given.filter(
            (g) =>
              g.service_id === s.id && g.kind === "dedicated" && !g.given_by,
          ).length,
      );
  }
  const free = pool.filter(isFree).slice(promised, promised + count);
  if (free.length === count) return free.map((p) => p.address);
  const unheld = pool.filter((p) => p.kind === "dedicated" && !p.holder);
  if (unheld.length >= promised + count) mustList(pool);
  return null;
}

const roomiest = (a: ServerCapacity, b: ServerCapacity) =>
  (b.room?.memoryMb ?? 0) - (a.room?.memoryMb ?? 0) ||
  (b.room?.diskGb ?? 0) - (a.room?.diskGb ?? 0);

/** Where a new service goes. A customer's single Apps stay together: their team holds its whole plan on each server. */
export async function findRoom(
  _integrationId: string,
  customer: CustomerRow | null,
  sold: Sold,
  template: TemplateRef | null,
): Promise<Result<Room>> {
  const [servers, busy, empty] = await Promise.all([
    call("servers.capacity", {}),
    inProgress(),
    emptyManaged(),
  ]);
  const need = needOf(sold);
  const home = new Set<string>();
  if (template && customer) {
    if (customer.team_id)
      for (const s of await all("services", {
        team_id: customer.team_id,
        app_id: { ne: null },
        deleted_at: null,
      }))
        if (s.server_id) home.add(s.server_id);
    for (const s of busy)
      if (
        s.customer_id === customer.id &&
        s.job === "create" &&
        s.mode === "app" &&
        s.server_id
      )
        home.add(s.server_id);
  }
  // The team's plan grows on every server it is on.
  if (
    [...home].some(
      (id) =>
        !servers.some((s) => s.serverId === id && fits(s, need, busy, empty)),
    )
  )
    return noRoom(
      "The server of this customer's other apps has no room for this product. Free some space there, or move them.",
    );
  const candidates = servers
    .filter(
      (s) =>
        sellsOn(s) &&
        (home.size ? home.has(s.serverId) : fits(s, need, busy, empty)),
    )
    .sort(roomiest)
    .slice(0, SERVERS_TRIED);
  let silent: ReturnType<typeof askAgain> | undefined;
  for (const { serverId } of candidates)
    try {
      const { ip_kind, ip_count } = sold;
      const addresses = await addressesOn(serverId, ip_kind, ip_count, busy);
      if (addresses) return ok({ serverId, addresses });
    } catch (e) {
      silent = askAgain(e);
    }
  if (silent) return silent;
  return noRoom(
    candidates.length
      ? "No server with room for this product has an IP address for it. Add one in IP addresses."
      : "No server has room for this product. Add a server or free some space.",
  );
}
