import type { InstanceTeam } from "@deplocloud/sdk/manifest";
import { all, claim, one, release, remove, update } from "../shared/store";
import type { ServiceIpRow, ServiceRow } from "../shared/types";
import { keep } from "./ips";
import { act, ADDRESS_MISSING, at, errorOf, keyOf, tellAddress } from "./run";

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
