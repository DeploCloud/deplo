import type {
  IpAssignment,
  IpSubnet,
  PoolAddress,
} from "@deplocloud/sdk/manifest";
import type { ErrorCode } from "@deplocloud/sdk/ui";
import { ADDRESS_MISSING, missingOf, tellAddress } from "../engine";
import { attempt, budget, call } from "../shared/host";
import { logStaff } from "../shared/log";
import {
  all,
  claim,
  insert,
  one,
  release as giveBack,
  remove,
  update,
} from "../shared/store";
import {
  type CustomerRow,
  type Fn,
  type IpKind,
  ok,
  type Refusal,
  type Result,
  refuse,
  type ServiceIpRow,
  type ServiceRow,
} from "../shared/types";

const AT_ONCE = 1000;

interface Scanned {
  services: ServiceRow;
  customers: CustomerRow;
}
/** Every row of the table, page by page; only what `keep` takes stays in memory. */
export async function scan<
  T extends keyof Scanned,
  C extends keyof Scanned[T] & string,
>(
  table: T,
  columns: C[],
  keep: (row: Pick<Scanned[T], C>) => boolean,
): Promise<Pick<Scanned[T], C>[]> {
  const kept: Pick<Scanned[T], C>[] = [];
  for (let offset = 0; ; offset += AT_ONCE) {
    const rows = (await all(table, undefined, {
      columns: columns as never[],
      orderBy: [{ column: "id" as never }],
      limit: AT_ONCE,
      offset,
    })) as unknown as Pick<Scanned[T], C>[];
    kept.push(...rows.filter(keep));
    if (rows.length < AT_ONCE) return kept;
  }
}

export type SoldService = Pick<
  ServiceRow,
  "id" | "order_id" | "product_name" | "app_name" | "state"
>;
export interface Owner {
  customer:
    | (Pick<
        CustomerRow,
        "id" | "name" | "email" | "billing_id" | "created_at"
      > & {
        /** The integration's name: two billings may use the same number. */
        billing: string | null;
      })
    | null;
  service: (SoldService & Pick<ServiceRow, "created_at">) | null;
}

/** Who we sold each team to, and the App only when it is of that team: an answer for each, in order. */
export async function ownersOf(
  asked: {
    teamId: string | null;
    appId: string | null;
    /** The service that `service_ips` names for it. */
    serviceId?: string | null;
  }[],
): Promise<Owner[]> {
  if (!asked.length) return [];
  const teams = new Set(asked.map((a) => a.teamId));
  teams.delete(null);
  const services = await scan(
    "services",
    [
      "id",
      "order_id",
      "product_name",
      "app_name",
      "state",
      "created_at",
      "mode",
      "team_id",
      "app_id",
      "customer_id",
    ],
    (s) => teams.has(s.team_id),
  );
  const buyers = new Set(services.map((s) => s.customer_id));
  const customers = await scan(
    "customers",
    [
      "id",
      "name",
      "email",
      "billing_id",
      "created_at",
      "integration_id",
      "team_id",
    ],
    (c) => teams.has(c.team_id) || buyers.has(c.id),
  );
  const billings = await all("integrations", undefined, {
    columns: ["id", "name"],
    limit: AT_ONCE,
  });
  return asked.map(({ teamId, appId, serviceId }) => {
    if (!teamId) return { customer: null, service: null };
    const ofTeam = services.filter((s) => s.team_id === teamId);
    const service =
      (appId && ofTeam.find((s) => s.app_id === appId)) ||
      ofTeam.find((s) => s.id === serviceId) ||
      ofTeam.find((s) => s.mode === "managed");
    // The customer forgets a team that was deleted, its services do not.
    const customer = customers.find((c) =>
      service || ofTeam[0]
        ? c.id === (service || ofTeam[0]).customer_id
        : c.team_id === teamId,
    );
    return {
      customer: customer
        ? {
            id: customer.id,
            name: customer.name,
            email: customer.email,
            billing_id: customer.billing_id,
            created_at: customer.created_at,
            billing:
              billings.find((b) => b.id === customer.integration_id)?.name ??
              null,
          }
        : null,
      service: service
        ? {
            id: service.id,
            order_id: service.order_id,
            product_name: service.product_name,
            app_name: service.app_name,
            state: service.state,
            created_at: service.created_at,
          }
        : null,
    };
  });
}

export const holds = (s: { state: string }) =>
  s.state !== "deleted" && s.state !== "failed";

const noServer = () =>
  refuse("server_not_found", "provider", "There is no such server.");
const noAddress = () =>
  refuse(
    "address_not_found",
    "provider",
    "This server does not have that address.",
  );
const inUse = () =>
  refuse("address_in_use", "provider", "Somebody already uses this address.");
/** Everybody on a shared address goes out from it: whoever had it would answer for all of them. */
const isUsual = () =>
  refuse(
    "address_is_usual",
    "provider",
    "Everybody without an address of their own goes out from this one.",
  );
const again = (message = "The change did not end. Try again in a minute.") =>
  refuse("unavailable", "deplo", message, { retryAfter: 60 });
export const unread = (code: ErrorCode) =>
  code === "NOT_FOUND"
    ? noServer()
    : code === "RATE_LIMITED"
      ? refuse("rate_limited", "deplo", "Too many requests. Wait a minute.")
      : again();

/** Who has an address, for who handles only the addresses: a name, never an email or a number. */
export interface Held {
  customer: { name: string } | null;
  service: SoldService | null;
}
const heldBy = ({ customer, service }: Owner): Held => ({
  customer: customer && { name: customer.name },
  service,
});

export interface IpList {
  servers: { id: string; name: string; online: boolean }[];
  /** Null when there is no server. */
  serverId: string | null;
  addresses: (PoolAddress & {
    /** Null when nobody holds it as its own. */
    owner: Held | null;
    /** How many services answer on it, when it is shared. */
    users: number;
    /** A change that stopped half way: done again, it ends. */
    unfinished: {
      action: "assign" | "release";
      serviceId: string;
      owner: Held;
    } | null;
    /** What its service keeps without it, and how many of its own it was sold. */
    left: number;
    sold: number;
  })[];
  subnets: (IpSubnet & {
    /** Whose it is, when it is all of one customer. */
    owner: Held | null;
  })[];
}

/** Without a server, the first one. */
const list: Fn<{ serverId?: string }, IpList> = async ({ serverId }) => {
  const servers = (await call("servers.capacity", {})).map((s) => ({
    id: s.serverId,
    name: s.name,
    online: s.online,
  }));
  const server = serverId ?? servers[0]?.id;
  if (server === undefined)
    return ok({ servers, serverId: null, addresses: [], subnets: [] });
  if (!servers.some((s) => s.id === server)) return noServer();
  const [read, subnets] = await Promise.all([
    attempt("ip.pool.read", { serverId: server }),
    attempt("ip.subnets.read", { serverId: server }),
  ]);
  if (read.code) return unread(read.code);
  if (subnets.code) return unread(subnets.code);

  const rows = await addressesOn(server);
  const here = await scan(
    "services",
    [
      "id",
      "state",
      "mode",
      "job",
      "server_id",
      "team_id",
      "app_id",
      "ip_kind",
      "ip_count",
    ],
    (s) => s.server_id === server && holds(s),
  );
  const live = new Set(here.map((s) => s.id));
  const own = (a: PoolAddress) =>
    rows.filter((r) => r.address === a.address && !isShared(r));

  const halfDone = (a: PoolAddress) => {
    for (const r of own(a)) {
      const s = here.find((x) => x.id === r.service_id);
      if (!s || !canTake(s)) continue;
      const ours = isOurs(s, a.holder, own(a));
      if (
        ours &&
        r.assignment_id === a.holder!.assignmentId &&
        !rows.some((x) => x.service_id === s.id && isShared(x))
      )
        continue;
      return {
        action:
          ours || (!a.holder && !r.assignment_id)
            ? ("assign" as const)
            : ("release" as const),
        serviceId: s.id,
        team: { teamId: s.team_id, appId: s.app_id, serviceId: s.id },
      };
    }
    return null;
  };
  // The free ones of a subnet are said once, by the subnet.
  const pool = read.value.filter(
    (a) =>
      a.onServer ||
      a.holder ||
      a.kind === null ||
      own(a).length ||
      subnets.value.find((s) => s.cidr === a.subnet)?.use !== a.kind,
  );
  const half = pool.map(halfDone);
  const owners = (
    await ownersOf([
      ...pool.map((a) => ({
        teamId: a.holder?.teamId ?? null,
        appId: a.holder?.appId ?? null,
        serviceId: (
          own(a).find((r) => r.assignment_id === a.holder?.assignmentId) ??
          own(a)[0]
        )?.service_id,
      })),
      ...half.map((u) => u?.team ?? { teamId: null, appId: null }),
      ...subnets.value.map((s) => ({
        teamId: s.team?.id ?? null,
        appId: null,
      })),
    ])
  ).map(heldBy);
  return ok({
    servers,
    serverId: server,
    addresses: pool.map((a, i) => {
      const u = half[i];
      const service = here.find((s) => s.id === owners[i].service?.id);
      return {
        ...a,
        owner: a.holder ? owners[i] : null,
        users: rows.filter(
          (r) =>
            r.address === a.address && isShared(r) && live.has(r.service_id),
        ).length,
        unfinished: u && {
          action: u.action,
          serviceId: u.serviceId,
          owner: owners[pool.length + i],
        },
        left: rows.filter(
          (r) =>
            r.service_id === service?.id &&
            r.address !== a.address &&
            !isShared(r),
        ).length,
        sold: service?.ip_kind === "dedicated" ? service.ip_count : 0,
      };
    }),
    subnets: subnets.value.map((s, i) => ({
      ...s,
      owner: s.team && owners[2 * pool.length + i],
    })),
  });
};

const canTake = (s: Pick<ServiceRow, "state" | "job">) =>
  (s.state === "active" || s.state === "suspended") && !s.job;

const FOUND = 50;
export interface Takers {
  services: (SoldService & { customer: string })[];
  more: boolean;
}

/** The services of a server that can get an address, by customer, order or product. */
const services: Fn<{ serverId: string; search: string }, Takers> = async ({
  serverId,
  search,
}) => {
  const here = await scan(
    "services",
    [
      "id",
      "order_id",
      "product_name",
      "app_name",
      "state",
      "job",
      "server_id",
      "customer_id",
    ],
    // An empty Managed that a Deplo move left with no server goes where its address is.
    (s) => (s.server_id === serverId || !s.server_id) && canTake(s),
  );
  const buyers = new Set(here.map((s) => s.customer_id));
  const names = new Map(
    (await scan("customers", ["id", "name"], (c) => buyers.has(c.id))).map(
      (c) => [c.id, c.name],
    ),
  );
  const text = String(search ?? "")
    .trim()
    .toLowerCase();
  const found = here
    .map(({ id, order_id, product_name, app_name, state, customer_id }) => ({
      id,
      order_id,
      product_name,
      app_name,
      state,
      customer: names.get(customer_id) ?? "",
    }))
    .filter((s) =>
      [s.customer, s.order_id, s.product_name].some((x) =>
        x.toLowerCase().includes(text),
      ),
    )
    .sort((a, b) =>
      a.customer === b.customer
        ? a.order_id > b.order_id
          ? 1
          : -1
        : a.customer.toLowerCase() < b.customer.toLowerCase()
          ? -1
          : 1,
    );
  return ok({ services: found.slice(0, FOUND), more: found.length > FOUND });
};

const isShared = (r: ServiceIpRow) => r.kind === "shared";

export async function addressesOn(
  server_id: string,
  address?: string,
): Promise<ServiceIpRow[]> {
  const found: ServiceIpRow[] = [];
  for (let offset = 0; ; offset += AT_ONCE) {
    const rows = (await all(
      "service_ips",
      { server_id, ...(address === undefined ? {} : { address }) },
      {
        orderBy: [{ column: "service_id" }, { column: "address" }],
        limit: AT_ONCE,
        offset,
      },
    )) as ServiceIpRow[];
    found.push(...rows);
    if (rows.length < AT_ONCE) return found;
  }
}

/** Null is out of the pool. */
const setKind: Fn<
  { serverId: string; address: string; kind: IpKind | null },
  null
> = async ({ serverId, address, kind }, who) => {
  if (kind !== null && kind !== "shared" && kind !== "dedicated")
    return refuse("invalid_value", "provider", "There is no such kind.");
  const pool = await attempt("ip.pool.read", { serverId });
  if (pool.code) return unread(pool.code);
  const now = pool.value.find((a) => a.address === address);
  if (!now) return noAddress();
  if (now.kind === kind) return ok(null);
  if (kind === "dedicated" && now.usual) return isUsual();
  if (now.holder) return inUse();
  const users = new Set(
    (await addressesOn(serverId, address)).map((r) => r.service_id),
  );
  if (
    users.size &&
    (
      await scan(
        "services",
        ["id", "state"],
        (s) => users.has(s.id) && holds(s),
      )
    ).length
  )
    return inUse();
  const done = await attempt("ip.pool.set", { serverId, address, kind });
  // Deplo refuses it when somebody got the address in the meantime.
  if (done.code === "CONFLICT" || done.code === "BAD_INPUT") return inUse();
  if (done.code) return unread(done.code);
  await logStaff(who, "ips.set_kind", address, kind ?? "not used");
  return ok(null);
};

/** Runs alone on the service: neither its own jobs nor another click change its addresses meanwhile. */
async function alone(
  id: string,
  run: (service: ServiceRow) => Promise<Result<null>>,
): Promise<Result<null>> {
  const token = await claim("services", { id });
  const service = await one("services", { id });
  if (!service)
    return refuse("service_not_found", "provider", "There is no such service.");
  if (!token) return again("The service is changing. Try again in a minute.");
  try {
    return await run(service);
  } finally {
    await giveBack("services", { id }, token, {});
  }
}

const STATES: Partial<Record<ServiceRow["state"], Refusal["code"]>> = {
  provisioning: "service_not_ready",
  failed: "service_failed",
  deleted: "service_closed",
};
function unready(
  service: ServiceRow,
  closing: boolean,
): Refusal["code"] | null {
  if (service.job === "move") return "service_moving";
  const code = STATES[service.state];
  if (code) return code;
  if (service.state === "closing" && !closing) return "not_in_this_state";
  if (service.job) return "unavailable";
  if (!service.team_id || (service.mode === "app" && !service.app_id))
    return "not_in_this_state";
  return null;
}

/**
 * `rows` are those of the address. The single Apps of a customer share one team: what the team holds is of
 * the service whose row has that very assignment, or of the one left half way.
 */
function isOurs(
  service: Pick<ServiceRow, "id" | "mode" | "team_id" | "app_id">,
  holder: PoolAddress["holder"],
  rows: ServiceIpRow[],
): boolean {
  if (!holder || holder.teamId !== service.team_id) return false;
  if (service.mode === "managed") return true;
  if (holder.appId !== null) return holder.appId === service.app_id;
  const named = rows.find((r) => r.assignment_id === holder.assignmentId);
  return named
    ? named.service_id === service.id
    : rows.some((r) => r.service_id === service.id && !isShared(r));
}

const holderOf = async (serverId: string, address: string) => {
  const pool = await attempt("ip.pool.read", { serverId });
  return pool.code
    ? { failed: unread(pool.code) }
    : { found: pool.value.find((a) => a.address === address), all: pool.value };
};

/** Why an action on a server failed, once the pool says it did not happen. */
async function whyNot(serverId: string) {
  const { value } = await attempt("servers.capacity", {});
  return value?.find((s) => s.serverId === serverId)?.online === false
    ? refuse(
        "server_unreachable",
        "provider",
        "The server does not answer. Try again when it is back.",
      )
    : again();
}

const assign: Fn<
  { serverId: string; address: string; serviceId: string },
  null
> = async ({ serverId, address, serviceId }, who) => {
  const time = budget();
  return alone(serviceId, async (service) => {
    const code = unready(service, false);
    if (code) return refuse(code, "provider", "The service cannot change now.");
    if (service.server_id && service.server_id !== serverId)
      return refuse(
        "not_in_this_state",
        "provider",
        "The service runs on another server.",
      );
    const before = await holderOf(serverId, address);
    if (before.failed) return before.failed;
    const at = before.found;
    if (!at) return noAddress();
    const rows = (await all("service_ips", {
      service_id: service.id,
    })) as ServiceIpRow[];
    const others = await addressesOn(serverId, address);
    if (at.holder && !isOurs(service, at.holder, others)) return inUse();
    if (!at.holder && at.usual) return isUsual();
    if (!at.holder && at.kind !== "dedicated")
      return refuse(
        "address_not_dedicated",
        "provider",
        "The address is not dedicated.",
      );

    const key = { service_id: service.id, address };
    let assignmentId = at.holder?.assignmentId;
    const main = !rows.some(
      (r) => r.address !== address && !isShared(r) && r.main,
    );
    // It takes the place of one that was sold and that the service lost.
    const missing = missingOf(
      service,
      rows.filter((r) => r.address !== address),
    );
    // Written first: a run that dies leaves a row that the next click completes.
    await insert("service_ips", {
      ...key,
      customer_id: service.customer_id,
      server_id: serverId,
      kind: "dedicated",
      main,
      given_by: missing > 0 ? null : (who?.userId ?? "staff"),
    });
    if (!assignmentId) {
      if (!time.has(6_000)) {
        await remove("service_ips", key);
        return again();
      }
      const customer = await one("customers", { id: service.customer_id });
      const given = await attempt("ip.assign", {
        serverId,
        address,
        teamId: service.team_id!,
        ...(service.mode === "app" ? { appId: service.app_id! } : {}),
        ...(customer ? { billingClientRef: customer.billing_id } : {}),
      });
      assignmentId = given.value?.assignmentId;
      if (!assignmentId) {
        // The answer may be lost and the work done: the pool knows.
        const after = await holderOf(serverId, address);
        if (after.failed) return after.failed;
        const holder = after.found?.holder ?? null;
        if (!isOurs(service, holder, [])) {
          await remove("service_ips", key);
          return holder ? inUse() : whyNot(serverId);
        }
        assignmentId = holder!.assignmentId;
      }
    }
    await update("service_ips", key, {
      kind: "dedicated",
      main,
      assignment_id: assignmentId,
    });
    // The customer answers on its own address now, and nobody else has this one.
    await remove("service_ips", { service_id: service.id, kind: "shared" });
    await remove("service_ips", {
      server_id: serverId,
      address,
      service_id: { ne: service.id },
    });
    if (!service.server_id)
      await update("services", { id: service.id }, { server_id: serverId });
    if (missing === 1)
      await update(
        "services",
        { id: service.id, error_code: ADDRESS_MISSING.code },
        { error_code: null, error_message: null, error_owner: null },
      );
    await tellAddress(service, `given ${assignmentId}`);
    await logStaff(who, "ips.assign", address, `order ${service.order_id}`);
    return ok(null);
  });
};

const release: Fn<{ serviceId: string; address: string }, null> = async (
  { serviceId, address },
  who,
) => {
  const time = budget();
  return alone(serviceId, async (service) => {
    const code = unready(service, true);
    if (code) return refuse(code, "provider", "The service cannot change now.");
    const rows = (await all("service_ips", {
      service_id: service.id,
    })) as ServiceIpRow[];
    const row = rows.find((r) => r.address === address);
    const serverId = row?.server_id ?? service.server_id;
    if (!serverId) return noAddress();
    const needed = () =>
      refuse(
        "address_is_main",
        "provider",
        "The service needs this address. Give it another one first.",
      );
    if (row && isShared(row)) return needed();
    const before = await holderOf(serverId, address);
    if (before.failed) return before.failed;
    const holder = before.found?.holder ?? null;
    const theirs = await addressesOn(serverId, address);
    const held = isOurs(service, holder, theirs);
    if (!held && !row) return noAddress();
    const next = rows.find((r) => r.address !== address && !isShared(r));
    if (held && !next && service.ip_kind === "dedicated") return needed();
    if (held) {
      if (!time.has(6_000)) return again();
      const done = await attempt("ip.release", {
        assignmentId: holder!.assignmentId,
      });
      if (done.code) {
        const after = await holderOf(serverId, address);
        if (after.failed) return after.failed;
        if (isOurs(service, after.found?.holder ?? null, theirs))
          return whyNot(serverId);
      }
    }
    // The new main first: at every step the service has an address to show.
    const shared = before.all?.find((a) => a.kind === "shared" && a.onServer);
    if (next && (!row || row.main))
      await update(
        "service_ips",
        { service_id: service.id, address: next.address },
        { main: true },
      );
    else if (!next && shared)
      await insert("service_ips", {
        service_id: service.id,
        customer_id: service.customer_id,
        address: shared.address,
        server_id: serverId,
        kind: "shared",
        main: true,
      });
    await remove("service_ips", { service_id: service.id, address });
    await tellAddress(
      service,
      `taken ${row?.assignment_id ?? holder?.assignmentId}`,
    );
    await logStaff(who, "ips.release", address, `order ${service.order_id}`);
    return ok(null);
  });
};

/** `ip.history` answers no more than these, with no sign of what it left out. */
export const HISTORY_ROWS = 200;

export interface HistoryRow extends IpAssignment {
  /** Null when the server is gone. */
  serverName: string | null;
  owner: Held;
}

const history: Fn<
  { address: string },
  { rows: HistoryRow[]; cut: boolean }
> = async ({ address }, who) => {
  // Before the read, so one that dies half way is written too.
  await logStaff(who, "ips.history", address);
  const read = await attempt("ip.history", { address });
  if (read.code === "BAD_INPUT") return noAddress();
  if (read.code) return unread(read.code);
  const links = (await all("service_ips", { address })) as ServiceIpRow[];
  const owners = await ownersOf(
    read.value.map((a) => ({
      ...a,
      serviceId: links.find((l) => l.assignment_id === a.id)?.service_id,
    })),
  );
  const servers = await attempt("servers.capacity", {});
  return ok({
    rows: read.value.map((a, i) => ({
      ...a,
      serverName:
        servers.value?.find((s) => s.serverId === a.serverId)?.name ?? null,
      owner: heldBy(owners[i]),
    })),
    cut: read.value.length >= HISTORY_ROWS,
  });
};

export const functions = {
  "ips.list": list,
  "ips.services": services,
  "ips.set_kind": setKind,
  "ips.assign": assign,
  "ips.release": release,
  "ips.history": history,
};
