import type { InstanceTeam, InstanceUser } from "@deplocloud/sdk/manifest";
import {
  type Action,
  attempt,
  codeOf,
  type Input,
  type Output,
} from "../shared/host";
import { queueCallback } from "../shared/outbox";
import { all, release, update } from "../shared/store";
import {
  type CustomerRow,
  type Job,
  type LifecycleOp,
  type Mode,
  type Owner,
  type Refusal,
  refuse,
  type ServiceRow,
} from "../shared/types";

export const EPOCH = "1970-01-01T00:00:00.000Z";
/** A lease lasts this long: past it, whatever a dead run had started has ended. */
const IN_FLIGHT_MS = 60_000;
export const SOON = 30_000;
export const NEXT_MINUTE = 60_000;
/** What a slow action needs before it starts. */
export const SLOW = 6_000;

export const at = (ms = 0) => new Date(Date.now() + ms).toISOString();
export const keyOf = ({
  integration_id,
  order_id,
}: Pick<ServiceRow, "integration_id" | "order_id">) => ({
  integration_id,
  order_id,
});
export const mayBeInFlight = (since: string) =>
  Date.now() - Date.parse(since) < IN_FLIGHT_MS;

/** Deplo said no to an action. A failed storage call is never one: nothing is decided on it. */
export class Refused extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
  /** The work may be done or not: only reading says it. Any other code is Deplo's own no. */
  get unclear(): boolean {
    return ["UNAVAILABLE", "TIMEOUT", "RATE_LIMITED", "INTERNAL"].includes(
      this.code,
    );
  }
}

export async function act<A extends Action>(
  action: A,
  input: Input<A>,
): Promise<Output<A>> {
  const done = await attempt(action, input);
  if (done.code !== undefined) throw new Refused(done.code, done.message);
  return done.value as Output<A>;
}

/** The same, null when the thing is gone. */
export const actOrGone = <A extends Action>(
  action: A,
  input: Input<A>,
): Promise<Output<A> | null> =>
  act(action, input).catch((e: unknown) => {
    if (e instanceof Refused && e.code === "NOT_FOUND") return null;
    throw e;
  });

/** Null only when Deplo answered that there is no such team. */
export const readTeam = async (teamId: string): Promise<InstanceTeam | null> =>
  (await actOrGone("instance.teams.read", { teamId }))?.[0] ?? null;

const PAGE = 200;
/** What Deplo lets a list skip. */
const LAST_PAGE = 10_000;

export async function allTeams(): Promise<InstanceTeam[]> {
  const teams: InstanceTeam[] = [];
  for (let offset = 0; offset <= LAST_PAGE; offset += PAGE) {
    const page = await act("instance.teams.read", { limit: PAGE, offset });
    teams.push(...page);
    if (page.length < PAGE) break;
  }
  return teams;
}

/** The team the service is in now: staff can hand an App over to another one. Null when it is gone. */
export async function teamNow(
  s: ServiceRow,
  read = readTeam,
): Promise<InstanceTeam | null> {
  const team = s.team_id ? await read(s.team_id) : null;
  if (s.mode !== "app" || !s.app_id) return team;
  if (team?.apps?.some((a) => a.id === s.app_id)) return team;
  const app = await actOrGone("apps.read", { appId: s.app_id });
  if (!app) return null;
  const now = await readTeam(app.teamId);
  if (now?.apps?.some((a) => a.id === app.id)) return now;
  throw new Refused("TIMEOUT", "The app is changing team.");
}

/** What a server that is off does not say is not a no: this throws, for the job to try again. */
export async function mustAnswer(serverId: string): Promise<void> {
  const server = (await act("servers.capacity", {})).find(
    (s) => s.serverId === serverId,
  );
  if (server?.online === false)
    throw new Refused("UNAVAILABLE", `${server.name} does not answer.`);
}

/** The address of the service, or its IPs, changed: the row learns it, and the billing hears it once for each `cause`. */
export async function tellAddress(s: ServiceRow, cause: string): Promise<void> {
  if (s.app_id) {
    // The generated address of an App follows its server and its IP.
    const { value: app } = await attempt("apps.read", { appId: s.app_id });
    if (app) {
      const seen = { url: app.url, app_name: app.name };
      await update("services", keyOf(s), seen);
      Object.assign(s, seen);
    }
  }
  await queueCallback(s, "service.address_changed", cause);
}

/** What `job_json` holds: what a dead run must leave to the next one. */
export interface JobData {
  /** When this creation, move or plan began: the cause of its callbacks. */
  attempt?: string;
  /** Its team already holds room on the server for other Apps. */
  counted?: boolean;
  /** The App opens ports, so its address is the team's. */
  ports?: boolean;
  /** When a Managed service asked for its team. */
  teamAt?: string;
  /** The Apps of the team that no service names, before it asked for its own. */
  apps?: string[];
  domain?: "asked" | "added";
  deployment?: string;
  /** When the customer's link ended before this creation sends one: another date is a link that left. */
  link?: string | null;
  /** A plan changed the processor or the memory of the App. */
  restart?: boolean;
  /** Addresses Deplo refused to give. */
  refused?: string[];
  /** The addresses before a plan that changes them. */
  ips?: string;
  /** The plan to go back to. */
  before?: Partial<ServiceRow>;
  from?: string;
  to?: string;
  /** What a move takes on the new server until the App is there. */
  need?: { cpu: number; memory: number; disk: number };
  /** No address was free on the new server: staff give one. */
  short?: boolean;
  /** The plan to go back to was still being carried out. */
  unfinished?: boolean;
  /** Why a move, or a plan, goes back. */
  why?: Refusal;
  /** When its team stopped with its last App: that stop is not staff's. */
  teamStop?: string;
  /** A lifecycle change that is written and not yet done. */
  op?: {
    op: LifecycleOp;
    by: "billing" | "staff";
    at: string;
    payUrl?: string | null;
    /** The staff member who clicked, and on what: the log hears it when it is done. */
    staff?: { userId: string; name: string; action: string };
  };
}
export const dataOf = (s: Pick<ServiceRow, "job_json">): JobData =>
  JSON.parse(s.job_json ?? "{}");

/** One service while its lease is ours. `set` is written by the next `save`, or at the end. */
export class Run {
  readonly data: JobData;
  user?: InstanceUser | null;
  /** This very run made the App: Deplo has nothing about it that we do not know. */
  isNew = false;
  private waiting: Partial<ServiceRow> = {};

  constructor(
    readonly service: ServiceRow,
    readonly customer: CustomerRow,
    private readonly token: string,
  ) {
    this.data = dataOf(service);
  }

  set(patch: Partial<ServiceRow>): void {
    Object.assign(this.service, patch);
    Object.assign(this.waiting, patch);
  }

  private written(patch: Partial<ServiceRow>): Partial<ServiceRow> {
    this.set({
      ...patch,
      job_json: Object.keys(this.data).length
        ? JSON.stringify(this.data)
        : null,
    });
    const { waiting } = this;
    this.waiting = {};
    return waiting;
  }

  /** Before an action, and right after one that gives an id. */
  async save(patch: Partial<ServiceRow> = {}): Promise<void> {
    const count = await update(
      "services",
      { ...keyOf(this.service), lease_token: this.token },
      this.written(patch),
    );
    if (count !== 1) throw new Error("The lease is somebody else's.");
  }

  async saveCustomer(patch: Partial<CustomerRow>): Promise<void> {
    await update("customers", { id: this.customer.id }, patch);
    Object.assign(this.customer, patch);
  }

  async end(patch: Partial<ServiceRow> = {}): Promise<void> {
    await release(
      "services",
      keyOf(this.service),
      this.token,
      this.written(patch),
    );
    this.set({ lease_token: null, lease_until: EPOCH });
  }

  /** The job is over; with an error, it did not end as asked. */
  over(error: Refusal | null = null): null {
    const { op, teamStop } = this.data;
    for (const k of Object.keys(this.data))
      delete this.data[k as keyof JobData];
    if (op) this.data.op = op;
    if (teamStop) this.data.teamStop = teamStop;
    this.set({ job: null, step: null, deadline_at: null, ...errorOf(error) });
    return null;
  }
}

export const errorOf = (e: Refusal | null) => ({
  error_code: e?.code ?? null,
  error_message: e?.message ?? null,
  error_owner: e?.owner ?? null,
});
export const problem = (
  code: Refusal["code"],
  owner: Owner,
  message: string,
): Refusal => ({ code, owner, message });
export const explained = (e: Refused): Refusal =>
  e.code === "UNAVAILABLE"
    ? problem("server_unreachable", "provider", e.message)
    : problem("unavailable", e.unclear ? "deplo" : "provider", e.message);

/** What whoever asks hears when a server does not answer: the same request may do later. */
export function askAgain(e: unknown) {
  if (!(e instanceof Refused)) throw e;
  const { code, owner, message } = explained(e);
  return refuse(code, owner, message, { retryAfter: 60 });
}

/** The next step, how long to wait before this one runs again, or null when the job is over. */
export type Next = string | number | null;
export type Steps = Record<string, (run: Run) => Promise<Next>>;

/** A creation that cannot go on: what it made is taken away, then the service is failed. */
export function fail(run: Run, error: Refusal): Next {
  run.set({ job: "cleanup" satisfies Job, ...errorOf(error) });
  return "app";
}

/** At most 100 characters, as Deplo takes them, and never half of one. */
export const shortName = (name: string, max = 100) =>
  name
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trim();
export const teamName = (customerName: string, mode: Mode) =>
  mode === "app"
    ? `${shortName(customerName, 95)} apps`
    : shortName(customerName);

/** Nothing sold is no limit. */
export const resourcesOf = (s: ServiceRow) => ({
  ...(s.cpu_millis ? { cpuMilli: s.cpu_millis } : {}),
  ...(s.memory_mb ? { memoryMb: s.memory_mb } : {}),
});

/** Whether a service still takes its part of the team's quota. */
export const holdsPlan = (s: ServiceRow) =>
  s.state !== "failed" && s.state !== "deleted" && s.job !== "cleanup";

/** The other services with a part in the quota of a team of single Apps. */
export const othersIn = async (teamId: string, s: ServiceRow) =>
  (await all("services", { team_id: teamId })).filter(
    (o) => o.id !== s.id && holdsPlan(o),
  );

export async function writeQuota(teamId: string, sold: ServiceRow[]) {
  const sum = (
    limit:
      | "cpu_millis"
      | "memory_mb"
      | "processes"
      | "disk_gb"
      | "bandwidth_mbit"
      | "apps"
      | "databases"
      | "backup_gb",
  ) => {
    const values = sold.map((s) => s[limit]);
    // One service without this limit leaves its team without it.
    return values.includes(null)
      ? null
      : values.reduce<number>((a, b) => a + b!, 0);
  };
  const newest = [...sold]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .find((s) => s.upgrade_url);
  await act("teams.quota", {
    teamId,
    // Zero of what Deplo sells by the unit is not sold; zero Apps is a limit.
    quota: {
      cpuMillis: sum("cpu_millis") || null,
      memoryMb: sum("memory_mb") || null,
      pids: sum("processes") || null,
      diskGb: sum("disk_gb") || null,
      bandwidthMbit: sum("bandwidth_mbit") || null,
      backupGb: sum("backup_gb") || null,
      maxApps: sum("apps"),
      maxDatabases: sum("databases"),
      upgradeUrl: newest?.upgrade_url ?? null,
    },
  });
}

/**
 * A team of single Apps stops with its last one, and stays so when that closure is cancelled (design §6.3):
 * it starts again for a service that must run. False when staff stopped it whole, which only staff undo.
 */
export async function openTeam(team: InstanceTeam): Promise<boolean> {
  if (!team.suspendedAt) return true;
  if (team.apps?.some((a) => !a.suspendedAt)) return false;
  if (team.closesAt) await act("teams.cancel_close", { teamId: team.id });
  await act("teams.reactivate", { teamId: team.id });
  return true;
}
/** The stop its team got by closing with its last App, seen as this App stops closing; undefined when staff stopped it. */
export const closureStop = (team: InstanceTeam, appId: string | null) =>
  (team.closesAt || team.apps?.every((a) => a.id === appId || a.closesAt)) &&
  team.suspendedAt
    ? team.suspendedAt
    : undefined;
/** Whether a service of the team wrote down that its stop came with a closure. */
export const stoppedByClosure = async (team: InstanceTeam, s: ServiceRow) =>
  [s, ...(await all("services", { team_id: team.id }))].some(
    (r) => dataOf(r).teamStop === team.suspendedAt,
  );
export const ADDRESS_MISSING = problem(
  "address_missing",
  "provider",
  "The service does not have all the dedicated IP addresses it was sold. Assign one in Hosting > IP addresses.",
);
export const ELSEWHERE = problem(
  "app_in_another_team",
  "provider",
  "The app is in another team now. Move it back in Deplo, or close the service in Hosting > Services: the app stays where it is.",
);
/** Why nothing of a single App may change here, when it is another customer's now. */
export async function elsewhere(s: ServiceRow): Promise<Refusal | null> {
  if (s.mode !== "app") return null;
  const now = await teamNow(s);
  return now && now.id !== s.team_id ? ELSEWHERE : null;
}
export const TEAM_STOPPED = problem(
  "unavailable",
  "provider",
  "Staff have the customer's whole team suspended. Reactivate the team, then try again.",
);

export const logFault = (where: string, e: unknown) =>
  console.error(`${where}: ${e instanceof Refused ? e.code : codeOf(e)}`);
