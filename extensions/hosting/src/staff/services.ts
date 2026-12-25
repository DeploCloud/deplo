import { lifecycle, move, retry } from "../engine";
import { budget, call } from "../shared/host";
import { logStaff } from "../shared/log";
import { all, one, type Where } from "../shared/store";
import {
  type ApiUsage,
  type CustomerRow,
  type Fn,
  type LifecycleOp,
  LIMIT_NAMES,
  ok,
  type Page,
  PAGE_SIZE,
  refuse,
  type Result,
  type ServiceIpRow,
  type ServiceRow,
  type State,
} from "../shared/types";
import { usageOf } from "../usage";

/** All that a page shows of a service: nothing else of its row leaves the worker. */
const SHOWN = [
  "id",
  "order_id",
  "product_name",
  "state",
  "mode",
  "job",
  "step",
  "deadline_at",
  "app_name",
  "url",
  "domain",
  "error_code",
  "error_message",
  "error_owner",
  "created_at",
  "ready_at",
  "suspended_at",
  "delete_after",
  "deleted_at",
  ...LIMIT_NAMES,
] as const satisfies (keyof ServiceRow)[];
export type ServiceShown = Pick<ServiceRow, (typeof SHOWN)[number]>;
export const shown = (s: ServiceRow) =>
  Object.fromEntries(SHOWN.map((c) => [c, s[c]])) as unknown as ServiceShown;
/** As the staff log names it: an id says nothing to who reads. */
const nameOf = (s: ServiceRow) => `${s.product_name} (${s.order_id})`;
const answered = (r: Result<ServiceRow>): Result<ServiceShown> =>
  r.ok ? ok(shown(r.value)) : r;

export type ServiceListed = ServiceShown & { customer_name: string };

export interface ServiceDetail {
  service: ServiceShown;
  ips: ServiceIpRow[];
  /** Null when it cannot be measured now. */
  usage: ApiUsage | null;
  customer: Pick<CustomerRow, "id" | "name"> | null;
  /** The name of its server. */
  server: string | null;
  /** Where it can move now; empty when it cannot. */
  rooms: { id: string; name: string }[];
  /** Names of what a suspension or a closure could not stop yet. */
  pending: string[];
  /** How long a closed service is kept. */
  graceDays: number;
  /** What the person who asks may do. */
  may: { manage: boolean; customers: boolean };
}

const notFound = () =>
  refuse("service_not_found", "provider", "There is no such service.");

const SELECT_LIMIT = 1_000;

/**
 * Newest first. With a text, one select for each column, merged: a `where` has no OR.
 * shortcut: a search shows its newest 1000 rows; a longer one needs a narrower text.
 */
export async function search<T extends "customers" | "services">(
  table: T,
  columns: (keyof Where<T>)[],
  text: string | undefined,
  page: number,
  where: Where<T> = {},
) {
  const words = (text ?? "").trim().slice(0, 200);
  const from = Math.max(0, Math.trunc(page) || 0) * PAGE_SIZE;
  const orderBy = [
    { column: "created_at", direction: "desc" },
    { column: "id", direction: "desc" },
  ] as never;
  const read = (more: Where<T>, options: { limit: number; offset?: number }) =>
    all<T>(table, { ...where, ...more }, { orderBy, ...options });
  if (!words) {
    const rows = await read({}, { limit: PAGE_SIZE + 1, offset: from });
    return pageOf(rows, page);
  }
  const like = `%${words.replace(/[\\%_]/g, "\\$&")}%`;
  const found = await Promise.all(
    columns.map((c) =>
      read({ [c]: { like } } as Where<T>, {
        limit: Math.min(from + PAGE_SIZE + 1, SELECT_LIMIT),
      }),
    ),
  );
  const rows = [...new Map(found.flat().map((r) => [r.id, r])).values()].sort(
    (a, b) =>
      Date.parse(b.created_at) - Date.parse(a.created_at) ||
      (a.id < b.id ? 1 : -1),
  );
  return pageOf(rows.slice(from), page);
}
const pageOf = <R>(rows: R[], page: number): Page<R> => ({
  rows: rows.slice(0, PAGE_SIZE),
  page: Math.max(0, Math.trunc(page) || 0),
  more: rows.length > PAGE_SIZE,
});

const list: Fn<
  { search?: string; state?: State; page: number },
  Page<ServiceListed>
> = async ({ search: text, state, page }) => {
  const found = await search(
    "services",
    ["order_id", "product_name", "app_name", "domain"],
    text,
    page,
    state ? { state } : {},
  );
  const names = new Map<string, string>();
  await Promise.all(
    [...new Set(found.rows.map((s) => s.customer_id))].map(async (id) =>
      names.set(id, (await one("customers", { id }))?.name ?? ""),
    ),
  );
  return ok({
    ...found,
    rows: found.rows.map((s) => ({
      ...shown(s),
      customer_name: names.get(s.customer_id)!,
    })),
  });
};

/** A missing id would leave the `where` empty, and an empty one matches every row. */
export const byId = async <T extends "customers" | "services">(
  table: T,
  id: unknown,
) => (typeof id === "string" ? one(table, { id } as Where<T>) : null);

const ALLOWED: Record<LifecycleOp, State[]> = {
  suspend: ["active"],
  reactivate: ["suspended"],
  close: ["active", "suspended"],
  cancel_close: ["closing"],
};

type Standing = Pick<ServiceRow, "state" | "job">;

/** What staff may do to it now, in the order of the buttons. */
export const opsOf = ({ state, job }: Standing): LifecycleOp[] =>
  job === "move"
    ? []
    : (Object.keys(ALLOWED) as LifecycleOp[]).filter((op) =>
        ALLOWED[op].includes(state),
      );

const wrongState = () =>
  refuse(
    "not_in_this_state",
    "provider",
    "The service is not in a state that allows this. Reload the page.",
  );

function refusalOf(service: Standing, op: LifecycleOp) {
  const { state, job } = service;
  if (job === "move")
    return refuse(
      "service_moving",
      "provider",
      "The service is moving to another server. Wait until it ends.",
    );
  if (opsOf(service).includes(op)) return null;
  if (state === "provisioning")
    return refuse(
      "service_not_ready",
      "provider",
      "The service is still being prepared. Wait until it is ready.",
    );
  if (state === "failed")
    return refuse(
      "service_failed",
      "provider",
      "The service was never created. Try to create it again.",
    );
  if (state === "closing" || state === "deleted")
    return refuse("service_closed", "provider", "The service is closed.");
  return op === "cancel_close"
    ? refuse(
        "service_not_closing",
        "provider",
        "There is no closure to cancel.",
      )
    : wrongState();
}

/** `customers.lifecycle` and `services.lifecycle` differ only in the permission they need. */
export const lifecycleAs =
  (action: string): Fn<{ serviceId: string; op: LifecycleOp }, ServiceShown> =>
  async ({ serviceId, op }, who) => {
    if (!Object.hasOwn(ALLOWED, String(op)))
      return refuse("invalid_request", "provider", "Unknown operation.");
    const service = await byId("services", serviceId);
    if (!service) return notFound();
    const refusal = refusalOf(service, op);
    if (refusal) return refusal;
    const done = await lifecycle(service, op, { by: "staff" });
    if (done.ok) await logStaff(who, action, nameOf(service), op);
    return answered(done);
  };

/**
 * The servers, and those this App can go to: Deplo counts what a team was sold whole on every server
 * the team uses, so the App takes the need of its siblings along.
 */
async function roomsOf(service: ServiceRow) {
  const servers = await call("servers.capacity", {});
  const { mode, state, job, team_id } = service;
  if (mode !== "app" || state !== "active" || job || !team_id)
    return { servers, rooms: [] };
  const siblings = (await all("services", { team_id })).filter(
    (s) => s.state !== "failed" && s.state !== "deleted",
  );
  const home = new Set(
    siblings.filter((s) => s.id !== service.id).map((s) => s.server_id),
  );
  const fits = (
    limit: "cpu_millis" | "memory_mb" | "disk_gb",
    room: number | undefined,
  ) => {
    const need = siblings.reduce((sum, s) => sum + (s[limit] ?? 0), 0);
    return !need || (room !== undefined && need <= room);
  };
  return {
    servers,
    rooms: servers.filter(
      (s) =>
        s.serverId !== service.server_id &&
        s.online &&
        !(s.sharedUserIds && !s.accepted) &&
        (home.has(s.serverId) ||
          (fits("cpu_millis", s.room?.cpuMillis) &&
            fits("memory_mb", s.room?.memoryMb) &&
            fits("disk_gb", s.room?.diskGb))),
    ),
  };
}

/** A server that is off keeps its Apps running: the state alone would say they are stopped. */
async function pendingOf({ state, mode, team_id, app_id }: ServiceRow) {
  if (!team_id || (state !== "suspended" && state !== "closing")) return [];
  const [team] = await call("instance.teams.read", { teamId: team_id });
  const held = mode === "app" ? team?.apps?.find((a) => a.id === app_id) : team;
  return held?.pendingStops ?? [];
}

const read: Fn<{ id: string }, ServiceDetail> = async ({ id }, who) => {
  const service = await byId("services", id);
  if (!service) return notFound();
  const [ips, customer, pending, { servers, rooms }, { graceDays }] =
    await Promise.all([
      all("service_ips", { service_id: service.id }),
      one("customers", { id: service.customer_id }),
      pendingOf(service),
      roomsOf(service),
      call("hosting.settings.write", { op: "read" }),
    ]);
  // A team deleted from Deplo's own pages has no use to read, and its service still opens.
  const measured = service.team_id && service.state !== "deleted";
  const [usage = null] = measured
    ? await usageOf([service], budget(5_000)).catch(() => [])
    : [];
  const may = (name: string) =>
    !!who?.permissions.includes(`ext.hosting.${name}`);
  return ok({
    service: shown(service),
    ips: ips.sort((a, b) => Number(b.main) - Number(a.main)),
    usage,
    customer: customer && { id: customer.id, name: customer.name },
    server: servers.find((s) => s.serverId === service.server_id)?.name ?? null,
    rooms: rooms.map((s) => ({ id: s.serverId, name: s.name })),
    pending,
    graceDays,
    may: { manage: may("manage_services"), customers: may("view_customers") },
  });
};

const again: Fn<{ id: string }, ServiceShown> = async ({ id }, who) => {
  const service = await byId("services", id);
  if (!service) return notFound();
  if (service.state !== "failed") return wrongState();
  const done = await retry(service);
  if (done.ok) await logStaff(who, "services.retry", nameOf(service));
  return answered(done);
};

const toServer: Fn<{ id: string; serverId: string }, ServiceShown> = async (
  { id, serverId },
  who,
) => {
  const time = budget();
  const service = await byId("services", id);
  if (!service) return notFound();
  if (service.mode !== "app")
    return refuse(
      "only_single_apps",
      "provider",
      "Only a single app can move to another server.",
    );
  if (service.job === "move") return refusalOf(service, "suspend")!;
  if (service.state !== "active" || service.job) return wrongState();
  const { servers, rooms } = await roomsOf(service);
  const target = servers.find((s) => s.serverId === serverId);
  if (!target)
    return refuse("server_not_found", "provider", "There is no such server.");
  if (!target.online)
    return refuse(
      "server_unreachable",
      "provider",
      `${target.name} does not answer. Try again when it is back.`,
    );
  if (!rooms.includes(target))
    return refuse(
      "no_capacity",
      "provider",
      `${target.name} has no room for this service.`,
    );
  const done = await move(service, serverId, time);
  if (done.ok)
    await logStaff(who, "services.move", nameOf(service), target.name);
  return answered(done);
};

export const functions = {
  "services.list": list,
  "services.read": read,
  "services.lifecycle": lifecycleAs("services.lifecycle"),
  "services.retry": again,
  "services.move": toServer,
};
