import type { PoolAddress } from "@deplocloud/sdk/manifest";
import { attempt, type Budget } from "../shared/host";
import { all, insert, one, remove, update } from "../shared/store";
import type { IpKind, ServiceIpRow, ServiceRow } from "../shared/types";
import {
  act,
  actOrGone,
  at,
  mustAnswer,
  NEXT_MINUTE,
  Refused,
  type Run,
  SLOW,
} from "./run";

/** One of a subnet comes to the server only when somebody gets it. */
export const isFree = (p: PoolAddress) =>
  p.kind === "dedicated" &&
  !p.usual &&
  (p.onServer || p.subnet !== null) &&
  !p.holder;

/** The agent names the address it goes out from: with none, it did not answer in time and none looks free. */
export function mustList(pool: PoolAddress[]): void {
  if (!pool.some((p) => p.usual))
    throw new Refused(
      "UNAVAILABLE",
      "The server does not say which addresses it has.",
    );
}

/** An App that opens ports needs the address on its team before it exists. */
export async function opensPorts(
  s: Pick<ServiceRow, "template_slug" | "variant_slug">,
): Promise<boolean> {
  if (!s.template_slug) return false;
  const [template] = await act("templates.read", {
    templateSlug: s.template_slug,
  });
  const variant = s.variant_slug
    ? template?.variants.find((v) => v.slug === s.variant_slug)
    : template?.variants[0];
  return variant?.publishesPorts ?? false;
}

/** Whose the dedicated addresses are: the App's own, or the whole team's (null). */
export async function holderOf(run: Run): Promise<string | null> {
  const { service: s, data } = run;
  if (s.mode === "managed" || s.ip_kind === "shared") return null;
  data.ports ??= await opensPorts(s);
  return data.ports ? null : s.app_id;
}

/** An address a lost answer gave this customer, that no service has yet. */
export async function unclaimed(
  run: Run,
  serverId: string,
  appId: string | null,
  pool: PoolAddress[],
): Promise<PoolAddress | null> {
  const claimed = await all("service_ips", { server_id: serverId });
  for (const p of pool) {
    if (p.holder?.teamId !== run.service.team_id || p.holder.appId !== appId)
      continue;
    if (
      claimed.some(
        (c) =>
          c.address === p.address &&
          (c.assignment_id || c.service_id === run.service.id),
      )
    )
      continue;
    // Staff may have given the team one by hand: that carries no number of the billing.
    const [now] = (await act("ip.history", { address: p.address })).filter(
      (h) => h.id === p.holder?.assignmentId,
    );
    if (
      now?.billingClientRef === run.customer.billing_id &&
      !(await one("ip_releases", { assignment_id: now.id }))
    )
      return p;
  }
  return null;
}

/** Gives an address back now, or leaves it to `runReleases`: no service waits for a server that is off. */
export async function giveBack(
  service_id: string,
  { server_id, address }: Pick<ServiceIpRow, "server_id" | "address">,
  assignment_id: string,
): Promise<void> {
  const { code } = await attempt("ip.release", { assignmentId: assignment_id });
  if (code !== undefined)
    await insert("ip_releases", {
      assignment_id,
      service_id,
      server_id,
      address,
    });
}

export async function keep(
  s: Pick<ServiceRow, "id" | "customer_id">,
  serverId: string,
  address: string,
  kind: IpKind,
  assignment_id: string | null,
  main: boolean,
): Promise<void> {
  const key = { service_id: s.id, address };
  const row = {
    ...key,
    customer_id: s.customer_id,
    server_id: serverId,
    kind,
    main,
    assignment_id,
    created_at: at(),
  };
  if (!(await insert("service_ips", row))) {
    // Half written, or of another server with the same address.
    const old = await one("service_ips", key);
    if (old?.assignment_id && old.assignment_id !== assignment_id)
      await giveBack(s.id, old, old.assignment_id);
    await update("service_ips", key, { ...row, given_by: null });
  }
  // A release by staff that died half way left the row of who had it before.
  if (kind === "dedicated")
    await remove("service_ips", {
      server_id: serverId,
      address,
      service_id: { ne: s.id },
    });
}

/** The shared address its Apps answer on, for a service with none of its own. */
export async function showShared(
  s: Pick<ServiceRow, "id" | "customer_id">,
  serverId: string,
  pool: PoolAddress[],
): Promise<void> {
  const shared = pool.find((p) => p.kind === "shared" && p.onServer);
  if (shared) await keep(s, serverId, shared.address, "shared", null, true);
}

/** Staff write the row first: a run that died after that left no assignment on it. */
export async function isOfRow(
  s: Pick<ServiceRow, "team_id" | "app_id">,
  row: ServiceIpRow,
  holder: NonNullable<PoolAddress["holder"]>,
): Promise<boolean> {
  if (row.assignment_id) return holder.assignmentId === row.assignment_id;
  if (holder.teamId !== s.team_id) return false;
  if (holder.appId !== null) return holder.appId === s.app_id;
  return !(await all("service_ips", { assignment_id: holder.assignmentId }))
    .length;
}

/** Gives the address back, if it is still the one of this row. A server that is gone took it along. */
export async function letGo(
  s: Pick<ServiceRow, "team_id" | "app_id">,
  row: ServiceIpRow,
): Promise<void> {
  if (row.kind === "dedicated") {
    const pool = await actOrGone("ip.pool.read", { serverId: row.server_id });
    const holder = pool?.find((p) => p.address === row.address)?.holder;
    if (holder && (await isOfRow(s, row, holder)))
      await giveBack(row.service_id, row, holder.assignmentId);
  }
  await remove("service_ips", {
    service_id: row.service_id,
    address: row.address,
  });
}

/**
 * One change towards the addresses the service was sold, on this server: "more" until there is nothing left to
 * do, "none" when no address is free. `arriving` leaves those of another server alone, `short` takes no other. What staff gave by hand
 * on this server was not sold: it is neither counted nor let go.
 */
export async function settleIps(
  run: Run,
  to: { serverId: string; appId: string | null },
  { arriving = false, short = false } = {},
): Promise<"done" | "more" | "none"> {
  const { service: s, data } = run;
  const { serverId, appId } = to;
  const rows = await all("service_ips", { service_id: s.id });
  const given = rows.filter((r) => r.server_id === serverId && r.given_by);
  const here = rows.filter(
    (r) => r.server_id === serverId && r.kind === s.ip_kind && !r.given_by,
  );
  const first = ![...here, ...given].some((r) => r.main);

  if (s.ip_kind === "shared" && !here.length && !given.length) {
    const pool = await act("ip.pool.read", { serverId });
    const shared = pool.find((p) => p.kind === "shared" && p.onServer);
    // Only to be shown: the App answers there with or without this row.
    if (shared) await keep(s, serverId, shared.address, "shared", null, true);
    else if (!short) await mustAnswer(serverId);
  }
  if (s.ip_kind === "dedicated" && here.length < s.ip_count && !short) {
    const pool = await act("ip.pool.read", { serverId });
    const ours = await unclaimed(run, serverId, appId, pool);
    if (ours) {
      const { address, holder } = ours;
      await keep(
        s,
        serverId,
        address,
        "dedicated",
        holder!.assignmentId,
        first,
      );
      return "more";
    }
    const free = pool.find(
      (p) => isFree(p) && !data.refused?.includes(p.address),
    );
    if (!free) {
      mustList(pool);
      await mustAnswer(serverId);
      return "none";
    }
    try {
      const { assignmentId } = await act("ip.assign", {
        serverId,
        address: free.address,
        teamId: s.team_id!,
        ...(appId ? { appId } : {}),
        billingClientRef: run.customer.billing_id,
      });
      await keep(s, serverId, free.address, "dedicated", assignmentId, first);
    } catch (e) {
      if (!(e instanceof Refused) || e.unclear) throw e;
      // Deplo may hold one back for ports that stayed on it: another one will do.
      (data.refused ??= []).push(free.address);
    }
    return "more";
  }
  if (arriving) return "done";
  const extra =
    s.ip_kind === "dedicated" && here.length > s.ip_count
      ? here
          .filter((r) => !r.main)
          .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
          .pop()
      : undefined;
  const last =
    extra ?? rows.find((r) => !here.includes(r) && !given.includes(r));
  if (!last) {
    if (first && given.length)
      await update(
        "service_ips",
        { service_id: s.id, address: given[0].address },
        { main: true },
      );
    return "done";
  }
  await letGo(s, last);
  return "more";
}

const RELEASES = 5;
/** What one costs at most. */
export const CALLS_A_RELEASE = 5;

/** Gives back the addresses that could not be when their service left them. There is no deadline: staff see them. */
export async function runReleases(budget: Budget, left: number): Promise<void> {
  const due = await all(
    "ip_releases",
    { next_run_at: { lte: at() } },
    {
      orderBy: [{ column: "next_run_at" }],
      limit: Math.min(RELEASES, Math.floor((left - 2) / CALLS_A_RELEASE)),
    },
  );
  if (!due.length) return;
  const servers = await act("servers.capacity", {});
  for (const { assignment_id, address } of due) {
    if (!budget.has(SLOW)) return;
    const key = { assignment_id };
    await update("ip_releases", key, { next_run_at: at(5 * NEXT_MINUTE) });
    // Its server may have another id since a Deplo move.
    const held = (await act("ip.history", { address })).find(
      (h) => h.id === assignment_id && !h.releasedAt,
    );
    const server = servers.find((s) => s.serverId === held?.serverId);
    if (server && !(await one("service_ips", key))) {
      if (!server.online) continue;
      await act("ip.release", { assignmentId: assignment_id });
    }
    await remove("ip_releases", key);
  }
}
