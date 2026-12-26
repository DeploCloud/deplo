import { sha256 } from "../shared/crypto";
import { logStaff, serviceNamed } from "../shared/log";
import { queueCallback } from "../shared/outbox";
import { claim, one, release, update } from "../shared/store";
import {
  type LifecycleOp,
  ok,
  type Result,
  refuse,
  type ServiceRow,
  type State,
} from "../shared/types";
import { bury, realOf } from "./reconcile";
import {
  act,
  at,
  closureStop,
  dataOf,
  ELSEWHERE,
  explained,
  type JobData,
  keyOf,
  NEXT_MINUTE,
  openTeam,
  readTeam,
  Refused,
  Run,
  stoppedByClosure,
  TEAM_STOPPED,
  teamNow,
} from "./run";

type Change = NonNullable<JobData["op"]>;
/** Our own reasons, which Deplo did not give. */
const OURS = ["suspended_by_staff", ELSEWHERE.code] as const;
const oursIn = (e: Refused) => OURS.find((code) => code === e.code);

const AFTER: Record<LifecycleOp, State> = {
  suspend: "suspended",
  reactivate: "active",
  close: "closing",
  cancel_close: "suspended",
};
const FROM: Record<LifecycleOp, State[]> = {
  suspend: ["active"],
  reactivate: ["suspended"],
  close: ["active", "suspended", "failed"],
  cancel_close: ["closing"],
};
/** Asked again, or already so. */
const ALREADY: Record<LifecycleOp, State[]> = {
  suspend: ["suspended"],
  reactivate: ["active"],
  close: ["closing", "deleted"],
  cancel_close: ["suspended"],
};

/** Why a service takes no change now, or null: it is being created, or moved. */
export function notNow(s: ServiceRow) {
  if (s.job === "move")
    return refuse(
      "service_moving",
      "provider",
      "The service is moving to another server. Try again when the move is over.",
    );
  if (s.state === "provisioning")
    return refuse(
      "service_not_ready",
      "billing",
      "Deplo is still preparing the service. Try again when it is ready.",
    );
  return null;
}

/** Why a change does not apply to a service in this state. */
export function closedTo({ state, order_id }: ServiceRow) {
  if (state === "failed")
    return refuse(
      "service_failed",
      "provider",
      `The creation of order ${order_id} failed. Create it again, or close it.`,
    );
  if (state === "active")
    return refuse(
      "service_not_closing",
      "billing",
      "The service is active: there is no closure to cancel.",
    );
  return refuse(
    "service_closed",
    "billing",
    state === "deleted"
      ? "The service was deleted."
      : "The service is closing. Cancel the closure first.",
  );
}

export const noSuchService = () =>
  refuse("service_not_found", "provider", "There is no such service.");
export const beingWorkedOn = () =>
  refuse(
    "unavailable",
    "deplo",
    "Deplo is still working on this service. Repeat the request as it is.",
    { retryAfter: 30 },
  );

const staffStopped = (order_id: string) =>
  `Staff suspended order ${order_id} in Deplo. Only staff can reactivate it, in Hosting > Services.`;
const suspendedByStaff = (order_id: string) =>
  refuse("suspended_by_staff", "provider", staffStopped(order_id));

/** Whether staff stopped it in Deplo's own pages, and no row says it yet. */
async function stoppedInDeplo(s: ServiceRow): Promise<boolean> {
  if (!s.team_id) return false;
  if (s.state === "active")
    return realOf(s, await readTeam(s.team_id))?.suspended_by === "staff";
  if (s.state !== "suspended" || s.mode !== "app") return false;
  // The Apps were stopped one by one: whoever stopped the whole team too is staff.
  const team = await readTeam(s.team_id);
  return (
    !!team?.suspendedAt &&
    !team.closesAt &&
    !!team.apps?.every((a) => a.suspendedAt) &&
    !(await stoppedByClosure(team, s))
  );
}

/** Who stopped the service, once this change is done. */
const stoppedBy = (s: ServiceRow, { op, by }: Change) =>
  op === "suspend" || op === "close"
    ? by === "staff"
      ? by
      : (s.suspended_by ?? by)
    : op === "reactivate"
      ? null
      : s.suspended_by;

/** The action itself, which Deplo lets repeat, and what the row learns from it. */
async function change(
  { service: s, data }: Run,
  { op, payUrl, at: asked }: Change,
): Promise<Partial<ServiceRow>> {
  const single = s.mode === "app";
  const now = await teamNow(s);
  if (!now) throw new Refused("NOT_FOUND", "It is gone.");
  if (now.id !== s.team_id)
    throw new Refused(ELSEWHERE.code, ELSEWHERE.message);
  const app = { appId: s.app_id! };
  const team = { teamId: s.team_id! };
  const link = payUrl === undefined ? {} : { payUrl };
  if (op === "suspend") {
    await (single
      ? act("apps.suspend", { ...app, ...link })
      : act("teams.suspend", { ...team, ...link }));
    return {
      suspended_at: s.suspended_at ?? at(),
      ...(payUrl === undefined ? {} : { pay_url: payUrl }),
    };
  }
  if (op === "reactivate") {
    // Finished later than it was asked: a stop that came in between is not its to undo.
    const since = (stop?: string | null) =>
      !!stop && Date.parse(stop) > Date.parse(asked);
    const own = single ? now.apps?.find((a) => a.id === s.app_id) : now;
    if (since(own?.suspendedAt)) {
      s.suspended_by = "staff";
      throw new Refused("suspended_by_staff", staffStopped(s.order_id));
    }
    if (single) {
      if (since(now.suspendedAt) || !(await openTeam(now)))
        throw new Refused("suspended_by_staff", TEAM_STOPPED.message);
      await act("apps.reactivate", app);
      delete data.teamStop;
    } else await act("teams.reactivate", team);
    return { suspended_at: null, pay_url: null };
  }
  if (op === "close") {
    const { closesAt } = await (single
      ? act("apps.close", app)
      : act("teams.close", team));
    return { delete_after: closesAt, suspended_at: s.suspended_at ?? at() };
  }
  const stop = single && closureStop(now, s.app_id);
  if (stop) data.teamStop = stop;
  await (single
    ? act("apps.cancel_close", app)
    : act("teams.cancel_close", team));
  return { delete_after: null };
}

async function finish(run: Run, asked: Change): Promise<Result<ServiceRow>> {
  const { service: s, data } = run;
  const log = async () => {
    const { staff, op, at: when } = asked;
    if (staff)
      await logStaff(
        { ...staff, permissions: [] },
        staff.action,
        serviceNamed(s),
        op,
        `act_${await sha256([s.id, op, when].join())}`,
      );
  };
  const unanswered = async (e: Refused) => {
    // What is written stays, and the next minute finishes it.
    await run.end();
    const { code, owner, message } = explained(e);
    return refuse(code, owner, message, { retryAfter: 30 });
  };
  if (s.state === "deleted") {
    // A creation that failed left nothing in Deplo: only what is told is still to do.
    await log();
    const gone = await bury(s);
    delete data.op;
    await run.end();
    return ok(gone);
  }
  let learnt: Partial<ServiceRow>;
  try {
    learnt = {
      ...(await change(run, asked)),
      suspended_by: stoppedBy(s, asked),
    };
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    if (e.unclear) return unanswered(e);
    if (
      e.code === ELSEWHERE.code &&
      asked.op === "close" &&
      asked.by === "staff"
    ) {
      // The service ends and the App stays: a closing date says that nobody lost it.
      await log();
      delete data.op;
      await run.end({ delete_after: at() });
      return ok(await bury(s, { appStays: true }));
    }
    // Deplo's own no: the row goes back to what is there.
    let real: Partial<ServiceRow> | null;
    try {
      real = realOf(s, await teamNow(s));
    } catch (again) {
      if (again instanceof Refused) return unanswered(again);
      throw again;
    }
    delete data.op;
    if (real) {
      await run.end(real);
      const { code, owner, message } = explained(e);
      const ours = oursIn(e);
      return ours
        ? refuse(ours, "provider", message)
        : refuse(code, owner, message);
    }
    if (asked.op === "close") await log();
    await run.end();
    const gone = await bury(s);
    return asked.op === "close" ? ok(gone) : closedTo(gone);
  }
  const { op } = data;
  if (op?.by === "staff")
    await queueCallback(
      { ...s, ...learnt },
      "service.state_changed",
      `${op.op} ${op.at}`,
    );
  await log();
  delete data.op;
  await run.end({
    ...learnt,
    checked_at: at(),
    // The limits of a plan changed while it was stopped wait for this.
    ...(asked.op === "reactivate" ? { next_run_at: at() } : {}),
  });
  return ok(s);
}

/**
 * Suspends, reactivates, closes or cancels a closure; repeating it is safe. What `by: "staff"` does reaches the
 * billing as `service.state_changed`; what the billing asked does not.
 */
export async function lifecycle(
  service: ServiceRow,
  op: LifecycleOp,
  {
    by,
    payUrl,
    staff,
  }: {
    by: "billing" | "staff";
    payUrl?: string | null;
    staff?: Change["staff"];
  },
): Promise<Result<ServiceRow>> {
  const row = await one("services", keyOf(service));
  if (!row) return noSuchService();
  const why = notNow(row);
  if (why) return why;
  const starts = FROM[op].includes(row.state);
  if (!starts && !ALREADY[op].includes(row.state)) return closedTo(row);
  if (row.state === "deleted") return ok(row);
  const left = dataOf(row).op;
  if (by === "billing" && !left && (await stoppedInDeplo(row)))
    row.suspended_by = "staff";
  if (
    by === "billing" &&
    op === "reactivate" &&
    left?.op !== "reactivate" &&
    row.suspended_by === "staff"
  )
    return suspendedByStaff(row.order_id);
  const token = await claim("services", keyOf(row));
  if (!token) return beingWorkedOn();
  const run = new Run(
    row,
    (await one("customers", { id: row.customer_id }))!,
    token,
  );
  const half = run.data.op?.op === op ? run.data.op : undefined;
  const asked: Change = {
    op,
    by: half?.by ?? by,
    at: half?.at ?? at(),
    staff: half?.staff ?? staff,
    ...(payUrl !== undefined
      ? { payUrl }
      : half?.payUrl !== undefined
        ? { payUrl: half.payUrl }
        : {}),
  };
  delete run.data.op;
  if (row.state === "failed") {
    const closed = { state: "deleted", deleted_at: at() } as const;
    const count = await update(
      "services",
      { ...keyOf(row), lease_token: token, state: "failed" },
      {
        ...closed,
        job_json: JSON.stringify({ op: asked } satisfies JobData),
        next_run_at: at(),
      },
    );
    if (!count) {
      // Somebody tried it again first.
      await release("services", keyOf(row), token, {});
      return beingWorkedOn();
    }
    Object.assign(row, closed);
    run.data.op = asked;
  } else if (starts || half) {
    // Written before it is done: a run that dies here is finished by the next minute.
    run.data.op = asked;
    await run.save({
      state: AFTER[op],
      next_run_at: at(),
      // Kept until it runs again: a refusal leaves it as it was.
      ...(op === "reactivate" ? {} : { suspended_by: stoppedBy(row, asked) }),
    });
  }
  return finish(run, asked);
}

/** Ends a change that a dead run, or a server that did not answer, left half way. */
export async function finishChange(service: ServiceRow): Promise<void> {
  // The others half way have their turn before this one comes back.
  const token = await claim("services", keyOf(service), undefined, {
    next_run_at: at(NEXT_MINUTE),
  });
  const row = token && (await one("services", keyOf(service)));
  if (!row) return;
  const customer = await one("customers", { id: row.customer_id });
  const run = new Run(row, customer!, token);
  if (run.data.op) await finish(run, run.data.op);
  else await run.end();
}
