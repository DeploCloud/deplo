import { attempt, call } from "../shared/host";
import { logStaff } from "../shared/log";
import { all, readKv, storageFull, writeKv } from "../shared/store";
import { type Fn, ok, refuse, type ServiceRow } from "../shared/types";

/** "Start selling", in the order it is done. */
export const STEPS = [
  "brand",
  "zone",
  "ip",
  "email",
  "backup",
  "product",
  "billing",
] as const;
export type StepName = (typeof STEPS)[number];
export interface Step {
  step: StepName;
  done: boolean;
  skipped: boolean;
  /** What an open step of two halves waits for. */
  missing?: "mail" | "test" | "product" | "active" | "integration" | "call";
}

export type ProblemKind =
  | "storage_full"
  | "creations_failed"
  | "services_gone"
  | "services_elsewhere"
  | "addresses_missing"
  | "addresses_owed"
  | "servers_offline"
  | "servers_full"
  | "callbacks_failed"
  | "emails_failed";
export interface Problem {
  kind: ProblemKind;
  count: number;
  /** The page of the extension that deals with it, when one does. */
  page: string | null;
  /** Of the servers. */
  names?: string[];
}

export interface Overview {
  counts: { active: number; provisioning: number; suspended: number };
  /** What needs somebody; each line leads to its page. */
  problems: Problem[];
  steps: Step[];
  /** An order came, whatever became of it. */
  sold: boolean;
  /** The permissions of who looks, without `ext.hosting.`. */
  can: string[];
}

const WEEK_MS = 7 * 24 * 3600_000;
/** Below this part of its size a server is almost sold out. */
const LEFT = 0.1;
const CHUNK = 1000;
// shortcut: a server's pool costs one call, and a run has 100; past these the step may miss an address.
const POOLS = 20;

type Counted = Pick<
  ServiceRow,
  | "id"
  | "state"
  | "customer_id"
  | "server_id"
  | "memory_mb"
  | "disk_gb"
  | "error_code"
>;

/** Every service that still exists, with only what the counts need. */
async function livingServices(): Promise<Counted[]> {
  const rows: Counted[] = [];
  for (let last = CHUNK; last === CHUNK;) {
    const part = await all(
      "services",
      { state: { ne: "deleted" } },
      {
        columns: [
          "id",
          "state",
          "customer_id",
          "server_id",
          "memory_mb",
          "disk_gb",
          "error_code",
        ],
        orderBy: [{ column: "id" }],
        limit: CHUNK,
        offset: rows.length,
      },
    );
    rows.push(...part);
    last = part.length;
  }
  return rows;
}

async function hasAddress(serverIds: string[]): Promise<boolean> {
  for (const serverId of serverIds.slice(0, POOLS)) {
    const { value } = await attempt("ip.pool.read", { serverId });
    if (value?.some((a) => a.kind !== null && (a.onServer || a.subnet)))
      return true;
  }
  return false;
}

const read: Fn<Record<string, never>, Overview> = async (_, who) => {
  const services = await livingServices();
  const count = (state: ServiceRow["state"]) =>
    services.filter((s) => s.state === state).length;
  const servers = (await attempt("servers.capacity", {})).value ?? [];

  const weekAgo = new Date(Date.now() - WEEK_MS).toISOString();
  const gone = await all(
    "services",
    {
      state: "deleted",
      delete_after: null,
      deleted_at: { gte: weekAgo },
      // A creation that failed and was then cancelled never was a service.
      ready_at: { ne: null },
    },
    { columns: ["id"], limit: CHUNK },
  );
  const owed = await all("ip_releases", undefined, {
    columns: ["assignment_id"],
    limit: CHUNK,
  });
  const untold = await all(
    "callbacks",
    { state: "failed", created_at: { gte: weekAgo } },
    { columns: ["id"], limit: CHUNK },
  );
  const unsent = await all(
    "customers",
    { activated: false, activation_expires_at: null },
    { columns: ["id"], limit: CHUNK },
  );
  const ready = new Set(
    services.filter((s) => s.state === "active").map((s) => s.customer_id),
  );
  // What is left is all a server says: its size is that plus what we sold there.
  const almostFull = servers.filter(({ serverId, room }) => {
    if (!room) return false;
    const here = services.filter(
      (s) => s.server_id === serverId && s.state !== "failed",
    );
    const low = (left: number, name: "memory_mb" | "disk_gb") =>
      left < LEFT * (left + here.reduce((sum, s) => sum + (s[name] ?? 0), 0));
    return low(room.memoryMb, "memory_mb") || low(room.diskGb, "disk_gb");
  });
  const offline = servers.filter((s) => !s.online);
  const names = (list: typeof servers) => ({
    count: list.length,
    page: "/servers",
    names: list.map((s) => s.name),
  });
  const problems: Problem[] = [
    { kind: "storage_full", count: Number(await storageFull()), page: null },
    { kind: "creations_failed", count: count("failed"), page: "/services" },
    { kind: "services_gone", count: gone.length, page: "/services" },
    {
      kind: "services_elsewhere",
      count: services.filter((s) => s.error_code === "app_in_another_team")
        .length,
      page: "/services",
    },
    {
      kind: "addresses_missing",
      count: services.filter((s) => s.error_code === "address_missing").length,
      page: "/ips",
    },
    { kind: "addresses_owed", count: owed.length, page: "/ips" },
    { kind: "servers_offline", ...names(offline) },
    { kind: "servers_full", ...names(almostFull) },
    {
      kind: "callbacks_failed",
      count: untold.length,
      page: "/integrations",
    },
    {
      kind: "emails_failed",
      count: unsent.filter((c) => ready.has(c.id)).length,
      page: "/customers",
    },
  ];

  const deplo = await call("hosting.settings.write", { op: "read" });
  const products = await all("products", undefined, { columns: ["active"] });
  const integrations = await all(
    "integrations",
    { disabled_at: null },
    { columns: ["last_seen_at"] },
  );
  const tested = !!(await readKv("email.tested_at"));
  const works: Record<StepName, true | Step["missing"]> = {
    brand: deplo.brandSet || undefined,
    zone: deplo.appsZoneSet || undefined,
    ip: (await hasAddress(servers.map((s) => s.serverId))) || undefined,
    email: !deplo.emailSet ? "mail" : tested || "test",
    backup:
      servers.some((s) => s.online && s.room && s.room.diskGb > 0) || undefined,
    product: products.length
      ? products.some((p) => p.active) || "active"
      : "product",
    billing: integrations.length
      ? integrations.some((i) => i.last_seen_at) || "call"
      : "integration",
  };
  const skipped = (await readKv("selling.skipped")) ?? [];
  return ok({
    counts: {
      active: count("active"),
      provisioning: count("provisioning"),
      suspended: count("suspended"),
    },
    problems: problems.filter((p) => p.count),
    steps: STEPS.map((step) => {
      const state = works[step];
      return {
        step,
        done: state === true,
        skipped: skipped.includes(step),
        ...(state && state !== true ? { missing: state } : {}),
      };
    }),
    sold:
      !!services.length ||
      !!(await all("services", undefined, { columns: ["id"], limit: 1 }))
        .length,
    can: (who?.permissions ?? []).map((p) => p.replace("ext.hosting.", "")),
  });
};

const skip: Fn<{ step: StepName; skipped: boolean }, null> = async (
  { step, skipped },
  who,
) => {
  if (!STEPS.includes(step) || typeof skipped !== "boolean")
    return refuse("invalid_request", "provider", "There is no such step.");
  const now = (await readKv("selling.skipped")) ?? [];
  await writeKv("selling.skipped", [
    ...now.filter((s) => s !== step),
    ...(skipped ? [step] : []),
  ]);
  await logStaff(who, "overview.skip", step, skipped ? "skipped" : "back");
  return ok(null);
};

export const functions = { "overview.read": read, "overview.skip": skip };
