import type { InstanceTeam } from "@deplocloud/sdk/manifest";
import { attempt, type Budget } from "../shared/host";
import { queueCallback } from "../shared/outbox";
import { all, one, remove, settings, update } from "../shared/store";
import type { ServiceRow, State } from "../shared/types";
import { WARN_CALLS, warnFull } from "../warnings";
import { follow, lookAtAddresses } from "./follow";
import { letGo } from "./ips";
import { finishChange } from "./lifecycle";
import {
  act,
  at,
  closureStop,
  dataOf,
  ELSEWHERE,
  errorOf,
  type JobData,
  keyOf,
  logFault,
  othersIn,
  readTeam,
  Refused,
  teamNow,
  writeQuota,
} from "./run";

const EACH_MINUTE = 20;
/** Of the 100 calls of a run, those for the services: the rest is read before them. */
const CALLS = 90;
/** Its team, its row and its usage. */
const LOOK = 3;
/** One callback. */
const QUEUE = 4;
/** The most one takes: a change to end, or a deletion. */
const HEAVY = 20;

/** What Deplo says of a service; null when its App, or its team, is not there. */
export function realOf(
  s: ServiceRow,
  team: InstanceTeam | null,
): Partial<ServiceRow> | null {
  const app =
    s.mode === "app" ? team?.apps?.find((a) => a.id === s.app_id) : undefined;
  if (!team || (s.mode === "app" && !app)) return null;
  // Whoever stops first: the App alone, or its whole team.
  const own = app?.suspendedAt ? app : team;
  const closes = [app?.closesAt, team.closesAt].filter((d) => d != null).sort();
  const state: State = closes.length
    ? "closing"
    : own.suspendedAt
      ? "suspended"
      : "active";
  return {
    state,
    suspended_at: own.suspendedAt,
    // Not asked from here, or the row would say who: staff did it in Deplo.
    suspended_by:
      state === "active"
        ? null
        : (s.suspended_by ?? (state === s.state ? null : "staff")),
    pay_url: own.suspendedPayUrl,
    delete_after: closes[0] ?? null,
    ...(app
      ? { server_id: app.serverId, app_name: app.name, url: app.url }
      : {}),
  };
}

/**
 * The service is gone from Deplo: told once, and what it held is let go. Each part can be done again.
 * With `appStays` its App is another customer's now, addresses included.
 */
export async function bury(
  s: ServiceRow,
  { appStays = false } = {},
): Promise<ServiceRow> {
  const gone = {
    state: "deleted",
    deleted_at: s.deleted_at ?? at(),
  } as const;
  await queueCallback({ ...s, ...gone }, "service.deleted", "deleted");
  const team = s.team_id ? await readTeam(s.team_id) : null;
  if (team && s.mode === "app") {
    const others = await othersIn(team.id, s);
    if (others.length) await writeQuota(team.id, others);
  }
  // Of a team that is still there Deplo frees nothing by itself.
  if (team && !appStays)
    for (const row of await all("service_ips", { service_id: s.id }))
      await letGo(s, row);
  await remove("service_ips", { service_id: s.id });
  const customer = await one("customers", { id: s.customer_id });
  if (customer && !team) {
    if (s.team_id && customer.team_id === s.team_id)
      await update(
        "customers",
        { id: customer.id },
        { team_id: null, team_name: null, team_intent_at: null },
      );
    if (
      customer.user_id &&
      (await act("users.read", { userId: customer.user_id })) === null
    )
      await update(
        "customers",
        { id: customer.id },
        { user_id: null, user_intent_at: null, activated: false },
      );
  }
  const set: Partial<ServiceRow> = {
    ...gone,
    job: null,
    step: null,
    job_json: null,
    checked_at: at(),
  };
  await update("services", keyOf(s), set);
  return { ...s, ...set };
}

const months = (back: number) => {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - back);
  return d.toISOString();
};
async function dropOldLogs(): Promise<void> {
  const { requestLogMonths, staffLogMonths } = await settings();
  await remove("billing_requests", { at: { lt: months(requestLogMonths) } });
  await remove("staff_actions", { at: { lt: months(staffLogMonths) } });
  await remove("callbacks", {
    state: { ne: "queued" },
    created_at: { lt: months(requestLogMonths) },
  });
}

const CHANGES = 2;

/** What a dead run, or no answer, left half way: a few each minute, and never all the time or the calls of the run. */
async function finishChanges(budget: Budget): Promise<number> {
  const now = at();
  const half = await all(
    "services",
    {
      job_json: { like: '%"op":{%' },
      next_run_at: { lte: now },
      lease_until: { lt: now },
    },
    { orderBy: [{ column: "next_run_at" }], limit: CHANGES },
  );
  for (const s of half) {
    if (!budget.has(5_000)) break;
    try {
      await finishChange(s);
    } catch (e) {
      logFault("reconcile", e);
      if (!(e instanceof Refused)) throw e;
    }
  }
  return half.length;
}

/** Deplo itself picks the server of a Managed's first App; with an address of its own, that is where it goes. */
async function wentElsewhere(
  s: ServiceRow,
  { apps = [] }: InstanceTeam,
  servers: string[],
): Promise<boolean> {
  return (
    s.mode === "managed" &&
    s.ip_kind === "shared" &&
    !s.job &&
    apps.length > 0 &&
    servers.includes(apps[0].serverId) &&
    !apps.some((a) => a.serverId === s.server_id) &&
    !(await one("service_ips", { service_id: s.id, kind: "dedicated" }))
  );
}

/** Staff may act in Deplo's own pages, and Deplo tells nobody of a deletion: the rows learn it here. */
export async function runReconcile(budget: Budget): Promise<void> {
  await dropOldLogs();
  const changes = await finishChanges(budget);
  // Created and not deleted: a service that failed was never ready.
  const rows = await all(
    "services",
    { ready_at: { ne: null }, deleted_at: null, lease_until: { lt: at() } },
    { orderBy: [{ column: "checked_at" }], limit: EACH_MINUTE },
  );
  const teams = new Map<string, InstanceTeam | null>();
  const look = async (id: string) => {
    if (!teams.has(id)) teams.set(id, await readTeam(id));
    return teams.get(id)!;
  };
  const { value: servers } = await attempt("servers.capacity", {});
  const ids = servers?.map((x) => x.serverId);
  let left = CALLS - 1 - changes * HEAVY;
  if (ids?.length) {
    const looked = await lookAtAddresses(ids, budget).catch((e: unknown) => {
      logFault("addresses", e);
      if (!(e instanceof Refused)) throw e;
      return 1;
    });
    // Its rows and the server's pool, then what was wrong.
    left -= 2 + looked * HEAVY;
  }
  for (const s of rows) {
    if (left < HEAVY || !budget.has(2_000)) return;
    left -= LOOK;
    try {
      if (dataOf(s).op) {
        await update("services", keyOf(s), { checked_at: at() });
        continue;
      }
      const seen: Partial<ServiceRow> = { checked_at: at() };
      const team = await teamNow(s, look);
      const real = realOf(s, team);
      if (!real) {
        left -= HEAVY - LOOK;
        await bury(s);
        continue;
      }
      if (team!.id !== s.team_id) {
        // Staff decide what becomes of it: until then the row stays as it was sold.
        await update("services", keyOf(s), { ...seen, ...errorOf(ELSEWHERE) });
        continue;
      }
      if (s.error_code === ELSEWHERE.code) Object.assign(seen, errorOf(null));
      if (
        ids?.length &&
        s.server_id &&
        !ids.includes(s.server_id) &&
        (!s.job || s.job === "plan")
      ) {
        left -= HEAVY - LOOK;
        await follow(s, team!, ids);
        continue;
      }
      if (ids && (await wentElsewhere(s, team!, ids))) {
        left -= HEAVY - LOOK;
        await follow(
          s,
          team!,
          ids.filter((id) => id !== s.server_id),
        );
        continue;
      }
      if (real.state !== s.state) {
        // Not asked from here, or the row would say it: staff did it in Deplo.
        left -= QUEUE;
        await queueCallback(
          { ...s, ...real },
          "service.state_changed",
          [
            real.state,
            real.suspended_at,
            real.delete_after,
            s.suspended_at,
            s.delete_after,
          ].join(),
        );
        if (s.job) seen.next_run_at = at();
      }
      const { server_id, ...rest } = real;
      Object.assign(seen, rest);
      const stop =
        s.mode === "app" &&
        s.state === "closing" &&
        real.state === "suspended" &&
        closureStop(team!, s.app_id);
      if (stop)
        seen.job_json = JSON.stringify({
          ...dataOf(s),
          teamStop: stop,
        } satisfies JobData);
      // Staff moved the App in Deplo's own pages: its addresses, and the billing, still have to follow.
      if (
        server_id &&
        server_id !== s.server_id &&
        !s.job &&
        rest.state === "active"
      )
        Object.assign(seen, {
          job: "move",
          step: "undo",
          job_json: JSON.stringify({
            attempt: at(),
            from: s.server_id,
          } as JobData),
          next_run_at: at(),
        });
      await update("services", { ...keyOf(s), state: s.state }, seen);
      // Deplo says only when a whole team fills up, and to nobody while the extension is paused.
      if (await warnFull({ ...s, ...seen })) left -= WARN_CALLS;
    } catch (e) {
      logFault("reconcile", e);
      if (!(e instanceof Refused)) throw e;
      // A server or a panel that does not answer says nothing about the service.
      await update("services", keyOf(s), { checked_at: at() });
    }
  }
}
