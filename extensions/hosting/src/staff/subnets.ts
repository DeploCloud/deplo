import type { IpSubnet, PoolAddress } from "@deplocloud/sdk/manifest";
import { attempt, budget } from "../shared/host";
import { logStaff } from "../shared/log";
import { one } from "../shared/store";
import { addressesOf, canon, looksRight } from "../shared/subnet";
import { type Fn, ok, refuse } from "../shared/types";
import { addressesOn, holds, scan, unread } from "./ips";

type Use = IpSubnet["use"];
const USES: Use[] = ["shared", "dedicated", "team"];

const noSubnet = () =>
  refuse(
    "subnet_not_found",
    "provider",
    "This server does not have that subnet.",
  );
const taken = () =>
  refuse(
    "subnet_in_use",
    "provider",
    "Somebody still uses an address of this subnet.",
  );
const invalid = () =>
  refuse("subnet_invalid", "provider", "It is not written like a subnet.", {
    field: "cidr",
  });
/** Deplo says one BAD_INPUT for all of it. */
const refused = () =>
  refuse(
    "subnet_refused",
    "provider",
    "It overlaps another subnet, or Deplo cannot give out its addresses.",
    { field: "cidr" },
  );

/** Whether a living service answers on one of them: those on a shared address have no holder for Deplo. */
async function answersOn(
  serverId: string,
  addresses: Iterable<string>,
): Promise<boolean> {
  const mine = new Set(addresses);
  const users = new Set(
    (await addressesOn(serverId))
      .filter((r) => mine.has(r.address))
      .map((r) => r.service_id),
  );
  if (!users.size) return false;
  const living = await scan(
    "services",
    ["id", "state"],
    (s) => users.has(s.id) && holds(s),
  );
  return living.length > 0;
}
const sharedIn = (pool: PoolAddress[], cidr: string) =>
  pool
    .filter((a) => a.subnet === cidr && a.kind === "shared")
    .map((a) => a.address);

/** Adds a subnet, or changes who gets its addresses. `serviceId`: the customer who has it all. */
const set: Fn<
  { serverId: string; cidr: string; use: Use; serviceId?: string },
  null
> = async ({ serverId, cidr: raw, use, serviceId }, who) => {
  if (!USES.includes(use))
    return refuse("invalid_value", "provider", "There is no such use.");
  const cidr = canon(String(raw ?? ""));
  if (!looksRight(cidr)) return invalid();
  const subnets = await attempt("ip.subnets.read", { serverId });
  if (subnets.code) return unread(subnets.code);
  const now = subnets.value.find((s) => s.cidr === cidr);
  const service =
    use === "team" && serviceId
      ? await one("services", { id: serviceId })
      : null;
  if (use === "team" && serviceId && !service?.team_id)
    return refuse("service_not_found", "provider", "There is no such service.");
  const teamId = service?.team_id ?? null;
  if (now?.use === use && (now.team?.id ?? null) === teamId) return ok(null);
  if (now?.held) return taken();
  if (now?.use === "shared") {
    const pool = await attempt("ip.pool.read", { serverId });
    if (pool.code) return unread(pool.code);
    if (await answersOn(serverId, sharedIn(pool.value, cidr))) return taken();
  }
  const done = await attempt("ip.subnets.set", {
    serverId,
    cidr,
    use,
    ...(teamId ? { teamId } : {}),
  });
  if (done.code === "CONFLICT" || done.code === "BAD_INPUT")
    return now ? taken() : refused();
  if (done.code) return unread(done.code);
  await logStaff(
    who,
    "ips.set_subnet",
    cidr,
    service ? `order ${service.order_id}` : use,
  );
  return ok(null);
};

const removeSubnet: Fn<{ serverId: string; cidr: string }, null> = async (
  { serverId, cidr },
  who,
) => {
  const pool = await attempt("ip.pool.read", { serverId });
  if (pool.code) return unread(pool.code);
  if (await answersOn(serverId, sharedIn(pool.value, cidr))) return taken();
  const done = await attempt("ip.subnets.remove", { serverId, cidr });
  if (done.code === "CONFLICT" || done.code === "BAD_INPUT") return taken();
  if (done.code) return unread(done.code);
  await logStaff(who, "ips.remove_subnet", cidr);
  return ok(null);
};

/** Says which addresses of a subnet nobody ever gets. */
const leaveOut: Fn<
  { serverId: string; cidr: string; addresses: string[] },
  null
> = async ({ serverId, cidr, addresses }, who) => {
  const time = budget();
  const [subnets, pool] = await Promise.all([
    attempt("ip.subnets.read", { serverId }),
    attempt("ip.pool.read", { serverId }),
  ]);
  if (subnets.code) return unread(subnets.code);
  if (pool.code) return unread(pool.code);
  const now = subnets.value.find((s) => s.cidr === cidr);
  if (!now) return noSubnet();
  const known = new Set([
    ...(addressesOf(cidr) ?? []),
    ...pool.value.filter((a) => a.subnet === cidr).map((a) => a.address),
  ]);
  const wanted = [...new Set(addresses.map((a) => a.trim().toLowerCase()))];
  const out = wanted.filter((a) => !now.leftOut.includes(a));
  const field = "leftOut";
  if (out.some((a) => !known.has(a)))
    return refuse(
      "address_not_found",
      "provider",
      "An address is not of this subnet.",
      { field },
    );
  const inUse = () =>
    refuse("address_in_use", "provider", "Somebody uses one of them.", {
      field,
    });
  if (await answersOn(serverId, out)) return inUse();
  const kind = now.use === "shared" ? "shared" : "dedicated";
  const changes = [
    ...out.map((address) => ({ address, kind: null })),
    ...now.leftOut
      .filter((a) => !wanted.includes(a))
      .map((address) => ({ address, kind }) as const),
  ];
  for (const change of changes) {
    if (!time.has(2_000)) return unread("TIMEOUT");
    const done = await attempt("ip.pool.set", { serverId, ...change });
    if (done.code === "CONFLICT" || done.code === "BAD_INPUT") return inUse();
    if (done.code) return unread(done.code);
  }
  if (changes.length)
    await logStaff(who, "ips.leave_out", cidr, wanted.join(", ") || "none");
  return ok(null);
};

export const functions = {
  "ips.set_subnet": set,
  "ips.remove_subnet": removeSubnet,
  "ips.leave_out": leaveOut,
};
