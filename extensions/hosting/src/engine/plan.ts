import { soldBy } from "../shared/service";
import { call } from "../shared/host";
import { all, one } from "../shared/store";
import {
  type Addons,
  LIMIT_NAMES,
  ok,
  type ProductRow,
  type Refusal,
  type Result,
  refuse,
  type ServiceRow,
} from "../shared/types";
import { diskUsedMb } from "../usage";
import { holderOf, settleIps } from "./ips";
import {
  addressesOn,
  emptyManaged,
  fits,
  inProgress,
  needOf,
  noRoom,
} from "./room";
import {
  act,
  at,
  elsewhere,
  errorOf,
  explained,
  mustAnswer,
  type Next,
  NEXT_MINUTE,
  othersIn,
  problem,
  Refused,
  resourcesOf,
  type Run,
  type Steps,
  tellAddress,
  writeQuota,
} from "./run";

const HOUR = 3_600_000;
const PLAN_COLUMNS = [
  "product_id",
  "product_name",
  "addons_json",
  "upgrade_url",
  "ip_kind",
  "ip_count",
  ...LIMIT_NAMES,
] as const satisfies (keyof ServiceRow)[];
type Plan = Pick<ServiceRow, (typeof PLAN_COLUMNS)[number]>;

const planOf = (s: ServiceRow) =>
  Object.fromEntries(PLAN_COLUMNS.map((c) => [c, s[c]])) as unknown as Plan;
/** The same extras in another order are the same extras. */
const sorted = (addons: Addons) =>
  JSON.stringify(Object.entries(addons).sort(([a], [b]) => (a < b ? -1 : 1)));
const extrasOf = (p: Pick<Plan, "addons_json">): Addons =>
  JSON.parse(p.addons_json);
const same = (a: Plan, b: Plan) =>
  sorted(extrasOf(a)) === sorted(extrasOf(b)) &&
  PLAN_COLUMNS.every((c) => c === "addons_json" || a[c] === b[c]);

/** What the service was sold before its extras: a product that changed since does not touch it. */
function withoutAddons(s: ServiceRow, product: ProductRow): ProductRow {
  const extras = extrasOf(s);
  const base = { ...product, name: s.product_name, upgrade_url: s.upgrade_url };
  for (const name of LIMIT_NAMES) {
    const extra = extras[name];
    const left = extra ? s[name]! - extra : s[name];
    // Only extras: nothing of it was in the product.
    base[name] = extra && !left && !product[name] ? product[name] : left;
  }
  const own = s.ip_count - (extras.dedicated_ips ?? 0);
  const shared = s.ip_kind === "shared" || own < 1;
  return {
    ...base,
    ip_kind: shared ? "shared" : "dedicated",
    ip_count: shared ? 1 : own,
  };
}

async function newPlan(
  s: ServiceRow,
  asked: ProductRow | null,
  addons: Addons | null,
): Promise<Result<Plan>> {
  const other = asked && asked.id !== s.product_id;
  if (
    other &&
    (asked.mode !== s.mode ||
      asked.template_slug !== s.template_slug ||
      asked.variant_slug !== s.variant_slug)
  )
    return refuse(
      "different_service_type",
      "billing",
      `The product "${asked.id}" is another kind of service. Order it as a new one.`,
    );
  if (!other && (!addons || sorted(addons) === sorted(extrasOf(s))))
    return ok(planOf(s));
  const row = asked ?? (await one("products", { id: s.product_id }));
  if (!row)
    return refuse(
      "product_not_found",
      "provider",
      `The product "${s.product_id}" is gone, so its extras cannot change. Move the service to another product.`,
    );
  const product = other ? row : withoutAddons(s, row);
  const extras = addons ?? extrasOf(s);
  const sold = soldBy(product, extras);
  if (!sold.ok) return sold;
  return ok({
    ...sold.value,
    product_id: product.id,
    product_name: product.name,
    upgrade_url: product.upgrade_url,
    addons_json: JSON.stringify(extras),
  });
}

/** Not measured is not refused. */
export const tooSmall = (usedMb: number | null, diskGb: number) =>
  usedMb !== null && usedMb > diskGb * 1024
    ? refuse(
        "plan_too_small",
        "billing",
        `The customer uses ${Math.ceil(usedMb / 1024)} GB of disk and the new plan has ${diskGb} GB.`,
      )
    : null;

/** Why the service cannot have this plan: the disk it uses, or the room on its server. */
async function objection(s: ServiceRow, plan: Plan) {
  if (plan.disk_gb && (s.disk_gb === null || plan.disk_gb < s.disk_gb)) {
    const small = tooSmall(await diskUsedMb(s), plan.disk_gb);
    if (small) return small;
  }
  const [had, has] = [needOf(s), needOf(plan)];
  const more = {
    cpu: has.cpu - had.cpu,
    memory: has.memory - had.memory,
    disk: has.disk - had.disk,
  };
  const grows = more.cpu > 0 || more.memory > 0 || more.disk > 0;
  const kept = s.ip_kind === plan.ip_kind ? s.ip_count : 0;
  if (!grows && plan.ip_count <= kept) return null;
  const busy = (await inProgress()).filter((o) => o.id !== s.id);
  if (grows) {
    const server = (await call("servers.capacity", {})).find(
      (c) => c.serverId === s.server_id,
    );
    if (!server || !fits(server, more, busy, await emptyManaged()))
      return noRoom(
        "The service's server has no room for the new plan. Free some space there, or move the service to another server.",
      );
  }
  if (
    plan.ip_count > kept &&
    !(await addressesOn(s.server_id!, plan.ip_kind, plan.ip_count - kept, busy))
  ) {
    try {
      await mustAnswer(s.server_id!);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      const { code, owner, message } = explained(e);
      return refuse(code, owner, message, { retryAfter: 60 });
    }
    return noRoom(
      "The service's server has no IP address for the new plan. Add one in IP addresses.",
    );
  }
  return null;
}

const addressesOf = async ({ id }: ServiceRow) =>
  (await all("service_ips", { service_id: id }))
    .map((r) => r.address)
    .sort()
    .join();

/** Writes the new plan on the service for the job to carry out, or says why not. */
export async function preparePlan(
  run: Run,
  product: ProductRow | null,
  addons: Addons | null,
): Promise<Refusal | null> {
  const { service: s, data } = run;
  const plan = await newPlan(s, product, addons);
  if (!plan.ok) return plan.error;
  delete data.why;
  if (same(planOf(s), plan.value)) return null;
  const no =
    (await elsewhere(s)) ?? (await objection(s, plan.value))?.error ?? null;
  if (no) return no;
  // A change whose quota Deplo has not taken yet goes back to the plan before both.
  if (s.job !== "plan" || (s.step && s.step !== "quota") || !data.before) {
    data.before = planOf(s);
    data.unfinished = s.job === "plan";
  }
  data.attempt = at();
  if (plan.value.ip_kind !== s.ip_kind || plan.value.ip_count !== s.ip_count)
    data.ips ??= await addressesOf(s);
  delete data.ports;
  delete data.refused;
  // Stays set when another plan follows before the App took this one.
  if (
    plan.value.cpu_millis !== s.cpu_millis ||
    plan.value.memory_mb !== s.memory_mb
  )
    data.restart = true;
  run.set({
    ...plan.value,
    job: "plan",
    step: "quota",
    next_run_at: at(),
    ...errorOf(null),
  });
  return null;
}

async function quota(run: Run): Promise<Next> {
  const { service: s, data } = run;
  const others = s.mode === "app" ? await othersIn(s.team_id!, s) : [];
  try {
    await writeQuota(s.team_id!, [...others, s]);
  } catch (e) {
    if (!(e instanceof Refused) || e.unclear || e.code === "NOT_FOUND") throw e;
    run.set(data.before!);
    const no = problem(
      "no_capacity",
      "provider",
      `Deplo does not give the team this plan: ${e.message}`,
    );
    if (!data.unfinished) return run.over(no);
    data.why = no;
    delete data.ports;
  }
  return "ips";
}

async function ips(run: Run): Promise<Next> {
  const { service: s, data } = run;
  const appId = await holderOf(run);
  const now = await settleIps(run, { serverId: s.server_id!, appId });
  if (now === "more") return "ips";
  if (now === "done") {
    if (data.ips !== undefined && data.ips !== (await addressesOf(s)))
      await tellAddress(s, data.attempt!);
    delete data.ips;
    return "limits";
  }
  delete data.refused;
  run.set(
    errorOf(
      problem(
        "no_capacity",
        "provider",
        "The server has no free dedicated IP address for the new plan. Add one in IP addresses.",
      ),
    ),
  );
  return NEXT_MINUTE;
}

async function limits(run: Run): Promise<Next> {
  const { service: s, data } = run;
  if (s.mode === "managed") return run.over();
  // Deplo takes no change on an App that is stopped: the reactivation calls this again.
  if (s.state !== "active") return HOUR;
  await act("apps.configure", { appId: s.app_id!, resources: resourcesOf(s) });
  // The generated address of an App follows its IP.
  const { url, name, latestDeployment } = await act("apps.read", {
    appId: s.app_id!,
  });
  run.set({ url, app_name: name });
  if (!data.restart) return run.over();
  data.deployment = latestDeployment?.id ?? "none";
  return "restart";
}

/** The containers take a new processor or memory limit only when they are made again. */
async function restart(run: Run): Promise<Next> {
  const { service: s, data } = run;
  if (s.state !== "active") return HOUR;
  await run.save();
  const { latestDeployment } = await act("apps.read", { appId: s.app_id! });
  // Another one since the limits were written, ours or not, has them.
  if ((latestDeployment?.id ?? "none") === data.deployment)
    await act("apps.deploy", { appId: s.app_id! });
  return run.over();
}

export const PLAN: Steps = { quota, ips, limits, restart };
