import { attempt, type Budget } from "../shared/host";
import { all, claim, one, settings, update } from "../shared/store";
import {
  type Job,
  ok,
  type Refusal,
  type Result,
  refuse,
  type ServiceRow,
} from "../shared/types";
import { CLEANUP } from "./cleanup";
import { CREATE } from "./create";
import { CALLS_A_RELEASE, runReleases } from "./ips";
import { MOVE } from "./move";
import { PLAN } from "./plan";
import { findRoom } from "./room";
import {
  at,
  errorOf,
  explained,
  fail,
  keyOf,
  logFault,
  type Next,
  NEXT_MINUTE,
  problem,
  Refused,
  Run,
  SLOW,
  SOON,
  type Steps,
} from "./run";

const JOBS: Record<Job, Steps> = {
  create: CREATE,
  cleanup: CLEANUP,
  plan: PLAN,
  move: MOVE,
};

const deadline = async () =>
  at((await settings()).maxWaitMinutes * NEXT_MINUTE);

const TOO_LATE = (last: string | null): Refusal =>
  problem(
    "unavailable",
    "provider",
    `Deplo did not finish the service in time.${last ? ` The last problem: ${last}` : ""}`,
  );

/** What a step's error does to its job: only a creation gives up, the others try again. */
function stumble(run: Run, e: unknown): Next {
  const { service: s } = run;
  logFault(`${s.job} ${s.step ?? "start"}`, e);
  if (!(e instanceof Refused)) return SOON;
  const why = explained(e);
  if (s.job === "create" && !e.unclear)
    return fail(run, { ...why, message: `Deplo refused: ${why.message}` });
  // A cleanup keeps saying why the creation failed.
  if (s.job !== "cleanup")
    run.set({
      error_code: why.code,
      error_message: why.message,
      error_owner: why.owner,
    });
  return s.job === "create" ? SOON : NEXT_MINUTE;
}

async function step(run: Run): Promise<Next> {
  const { service: s } = run;
  const steps = JOBS[s.job!];
  const name = s.step ?? Object.keys(steps)[0];
  if (s.job === "create") {
    s.deadline_at ??= await deadline();
    run.set({ deadline_at: s.deadline_at });
    const late = Date.now() >= Date.parse(s.deadline_at);
    // An App that is up is a service, however long it took to be seen.
    if (late && name !== "wait" && name !== "done")
      return fail(run, TOO_LATE(s.error_message));
  }
  return steps[name](run);
}

/** What a step costs at most, give or take: a run has 100 calls, and whoever starts it needs some. */
const CALLS_EACH = 6;

/** A service whose run dies comes back later each time, so that it never takes the turn of the others. */
const afterDeath = (dead: number) =>
  Math.min(NEXT_MINUTE * 2 ** dead, 30 * NEXT_MINUTE);

/** Works on one service while there is time, and calls; null when it did not even read it. */
export async function work(
  service: Pick<ServiceRow, "integration_id" | "order_id" | "job"> &
    Partial<Pick<ServiceRow, "dead_runs">>,
  budget: Budget,
  calls = 72,
): Promise<{ service: ServiceRow | null; spent: number }> {
  if (!service.job || !budget.has(SLOW)) return { service: null, spent: 0 };
  const key = keyOf(service);
  const dead = service.dead_runs ?? 0;
  const token = await claim("services", key, undefined, {
    dead_runs: dead + 1,
    next_run_at: at(afterDeath(dead)),
  });
  const row = await one("services", key);
  if (!token || !row) return { service: row, spent: 2 };
  const customer = await one("customers", { id: row.customer_id });
  if (!customer) throw new Error("A service without its customer.");
  const run = new Run(row, customer, token);
  let spent = 4;
  let wait = 0;
  while (row.job && spent < calls && budget.has(SLOW)) {
    spent += CALLS_EACH;
    const { job } = row;
    let next: Next;
    try {
      next = await step(run);
    } catch (e) {
      next = stumble(run, e);
    }
    if (typeof next === "number") {
      wait = next;
      break;
    }
    run.set({ step: next });
    // Once it takes things away, a run that dies must not leave a creation that goes on.
    if (row.job && row.job !== job) await run.save();
  }
  await run.end({ next_run_at: at(wait), dead_runs: 0 });
  return { service: row, spent };
}

/** As many steps of its job as fit in the time left; safe to call at any time. */
export const advance = async (
  service: Parameters<typeof work>[0],
  budget: Budget,
): Promise<ServiceRow> =>
  (await work(service, budget)).service ??
  (await one("services", keyOf(service)))!;

/** The App of a service changed: its job goes on at the next run. */
export async function wake(appId: string): Promise<void> {
  await update(
    "services",
    { app_id: appId, job: { ne: null } },
    { next_run_at: at() },
  );
}

/** A long job leaves some of the run to the others. */
const SHARE = 40;
/** Two calls each. */
const OFF_EACH_MINUTE = 10;

/** What waits for a server that is off gives up its turn at once; how many calls it took to say so. */
async function setAside(now: string): Promise<number> {
  const { value } = await attempt("servers.capacity", {});
  const off = (value ?? []).filter((s) => !s.online).slice(0, OFF_EACH_MINUTE);
  for (const { serverId, name } of off) {
    const where = {
      server_id: serverId,
      next_run_at: { lte: now },
      lease_until: { lt: now },
    };
    const wait = {
      next_run_at: at(NEXT_MINUTE),
      ...errorOf(
        problem("server_unreachable", "provider", `${name} does not answer.`),
      ),
    };
    // Past its deadline a creation has to end.
    await update(
      "services",
      { ...where, job: "create", deadline_at: { gt: now } },
      wait,
    );
    await update("services", { ...where, job: "plan" }, wait);
  }
  return 1 + 2 * off.length;
}

export async function runAdvance(budget: Budget): Promise<void> {
  const now = at();
  let left = 80 - (await setAside(now));
  const due = await all(
    "services",
    { job: { ne: null }, next_run_at: { lte: now }, lease_until: { lt: now } },
    {
      orderBy: [{ column: "dead_runs" }, { column: "next_run_at" }],
      limit: 20,
    },
  );
  for (const s of due) {
    if (left < 10 || !budget.has(SLOW)) return;
    const share = due.length > 1 ? Math.min(left, SHARE) : left;
    try {
      left -= (await work(s, budget, share)).spent;
    } catch (e) {
      logFault("advance", e);
      left -= share;
      // It failed and did not die: only a death makes it wait longer each time.
      await update("services", keyOf(s), {
        dead_runs: 0,
        next_run_at: at(NEXT_MINUTE),
      }).catch(() => {});
    }
  }
  if (left > 2 + CALLS_A_RELEASE)
    await runReleases(budget, left).catch((e: unknown) =>
      logFault("releases", e),
    );
}

/** Creates a failed service again: staff ask it, and so does a repeated order, which may have `bought` something else. */
export async function retry(
  service: ServiceRow,
  bought: Partial<ServiceRow> = {},
): Promise<Result<ServiceRow>> {
  const found = await one("services", keyOf(service));
  const row = found && { ...found, ...bought };
  if (row?.state !== "failed")
    return refuse(
      "not_in_this_state",
      "provider",
      "Only a service whose creation failed can be created again.",
    );
  const customer = await one("customers", { id: row.customer_id });
  const room = await findRoom(
    row.integration_id,
    customer,
    row,
    row.template_slug
      ? { slug: row.template_slug, variant: row.variant_slug }
      : null,
  );
  if (!room.ok) return room;
  const again: Partial<ServiceRow> = {
    ...bought,
    state: "provisioning",
    job: "create",
    step: null,
    job_json: JSON.stringify({ attempt: at() }),
    deadline_at: await deadline(),
    next_run_at: at(),
    server_id: room.value.serverId,
    error_code: null,
    error_message: null,
    error_owner: null,
  };
  // Of two that ask at once, one starts it; the other finds it started.
  await update("services", { ...keyOf(row), state: "failed" }, again);
  return ok((await one("services", keyOf(row)))!);
}
