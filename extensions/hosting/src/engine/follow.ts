import type { InstanceTeam } from "@deplocloud/sdk/manifest";
import type { Budget } from "../shared/host";
import { all, claim, one, release, remove, update } from "../shared/store";
import type { ServiceIpRow, ServiceRow } from "../shared/types";
import { isOfRow, keep, showShared } from "./ips";
import {
  act,
  ADDRESS_MISSING,
  at,
  errorOf,
  keyOf,
  SLOW,
  teamNow,
  tellAddress,
} from "./run";

/** Of the dedicated addresses it was sold, how many it does not have. */
export const missingOf = (s: ServiceRow, rows: ServiceIpRow[]): number =>
  s.ip_kind === "dedicated"
    ? s.ip_count -
      rows.filter((r) => r.kind === "dedicated" && !r.given_by).length
    : 0;

/**
 * Deplo no longer has the server of this service: staff took it away, or a Deplo move gave each one another id,
 * which only Deplo's own rows know. What is still there is followed; an address that is not, staff give again.
 */
export async function follow(
  service: ServiceRow,
  team: InstanceTeam,
  servers: string[],
): Promise<void> {
  const token = await claim("services", keyOf(service));
  if (!token) return;
  const s = (await one("services", keyOf(service)))!;
  const app = team.apps?.find((a) => a.id === s.app_id);
  let home = app?.serverId;
  let lost = false;
  for (const r of await all("service_ips", { service_id: s.id })) {
    if (servers.includes(r.server_id)) continue;
    const now =
      r.assignment_id &&
      (await act("ip.history", { address: r.address })).find(
        (h) => h.id === r.assignment_id && !h.releasedAt,
      )?.serverId;
    const key = { service_id: s.id, address: r.address };
    if (now && servers.includes(now)) {
      await update("service_ips", key, { server_id: now });
      home ??= now;
    } else if (r.kind === "dedicated") {
      await remove("service_ips", key);
      lost = true;
    }
  }
  // Nothing of an empty Managed says where it is, unless there is one server only.
  home ??=
    team.apps?.[0]?.serverId ?? (servers.length === 1 ? servers[0] : undefined);
  const rows = await all("service_ips", { service_id: s.id });
  if (home && s.ip_kind === "shared") {
    const pool = await act("ip.pool.read", { serverId: home });
    const shared = pool.find((p) => p.kind === "shared" && p.onServer);
    const old = rows.find((r) => r.kind === "shared");
    if (shared && old) {
      await keep(s, home, shared.address, "shared", null, old.main);
      if (old.address !== shared.address) {
        await remove("service_ips", { service_id: s.id, address: old.address });
        lost = true;
      }
    }
  }
  if (home && !rows.length && s.ip_kind === "dedicated")
    await showShared(s, home, await act("ip.pool.read", { serverId: home }));
  const missing = missingOf(s, rows) > 0;
  s.server_id = home ?? null;
  if (lost || missing || (app && app.url !== s.url))
    await tellAddress(s, `followed ${service.server_id}`);
  await release("services", keyOf(s), token, {
    server_id: s.server_id,
    checked_at: at(),
    ...(missing && !s.job ? errorOf(ADDRESS_MISSING) : {}),
  });
}

const LOST_EACH_MINUTE = 2;

/**
 * Staff can take an address away, or give it to somebody else, in Deplo's own pages. One server a minute: its
 * rows against what Deplo says. How many it had to look into.
 */
export async function lookAtAddresses(
  servers: string[],
  budget: Budget,
): Promise<number> {
  const minute = Math.floor(Date.now() / 60_000);
  const server_id = servers[minute % servers.length];
  // The rows first: what is given after this is in the pool, and not among them.
  const rows = await all("service_ips", {
    server_id,
    assignment_id: { ne: null },
  });
  if (!rows.length) return 0;
  const pool = await act("ip.pool.read", { serverId: server_id });
  const holderOf = (r: ServiceIpRow) =>
    pool.find((p) => p.address === r.address)?.holder;
  const wrong = rows.filter(
    (r) => holderOf(r)?.assignmentId !== r.assignment_id,
  );
  let left = LOST_EACH_MINUTE;
  for (const row of wrong) {
    if (!left || !budget.has(SLOW)) break;
    const { address, assignment_id } = row;
    const which = { id: row.service_id };
    const s = await one("services", which);
    // Its own job looks after it, or changes it right now.
    if (!s || s.job || !s.ready_at || s.deleted_at) continue;
    left--;
    // Gone, or another customer's: its addresses went with it.
    if ((await teamNow(s))?.id !== s.team_id) continue;
    const token = await claim("services", which);
    if (!token) continue;
    const key = { service_id: s.id, address };
    const now = await all("service_ips", { service_id: s.id });
    const still = now.some(
      (r) => r.address === address && r.assignment_id === assignment_id,
    );
    const holder = holderOf(row);
    const again =
      still &&
      holder &&
      (await isOfRow(s, { ...row, assignment_id: null }, holder));
    if (again)
      await update("service_ips", key, { assignment_id: holder.assignmentId });
    else if (still) {
      const others = now.filter((r) => r.address !== address);
      const missing = missingOf(s, others) > 0;
      if (missing) await update("services", which, errorOf(ADDRESS_MISSING));
      await remove("service_ips", key);
      const next = others.find((r) => r.kind === "dedicated");
      if (!next) await showShared(s, server_id, pool);
      else if (row.main)
        await update(
          "service_ips",
          { service_id: s.id, address: next.address },
          { main: true },
        );
      await tellAddress(s, `lost ${assignment_id}`);
    }
    await release("services", which, token, {});
  }
  return LOST_EACH_MINUTE - left;
}
