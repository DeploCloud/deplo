import type { Budget } from "../shared/host";
import { claim, one } from "../shared/store";
import {
  type Addons,
  ok,
  type ProductRow,
  type Refusal,
  type Result,
  type ServiceRow,
} from "../shared/types";
import { work } from "./advance";
import { beingWorkedOn, closedTo, noSuchService, notNow } from "./lifecycle";
import { prepareMove } from "./move";
import { preparePlan } from "./plan";
import { dataOf, keyOf, logFault, Run } from "./run";

export { advance, retry, runAdvance, wake } from "./advance";
export { missingOf } from "./follow";
export { lifecycle } from "./lifecycle";
export { runReconcile } from "./reconcile";
export { findRoom, type Room, type TemplateRef } from "./room";
export {
  ADDRESS_MISSING,
  readTeam,
  shortName,
  teamName,
  tellAddress,
} from "./run";

/** Writes a job on a service that is free, starts it, and says how it stands when the time ends. */
async function begin(
  service: ServiceRow,
  budget: Budget,
  prepare: (run: Run) => Promise<Refusal | null>,
): Promise<Result<ServiceRow>> {
  const token = await claim("services", keyOf(service));
  const row = await one("services", keyOf(service));
  if (!row) return noSuchService();
  if (!token) return notNow(row) ?? beingWorkedOn();
  const run = new Run(
    row,
    (await one("customers", { id: row.customer_id }))!,
    token,
  );
  let error: Refusal | null;
  try {
    error = notNow(row)?.error ?? (await prepare(run));
  } finally {
    await run.end();
  }
  if (error) return { ok: false, error };
  const asked = row.job;
  // Written, it is accepted: what goes wrong from here on is the next minute's.
  const done = await work(row, budget).catch((e: unknown) => {
    logFault("begin", e);
    return { service: null };
  });
  const now = done.service ?? row;
  const { why } = dataOf(now);
  if (asked === "plan" && why) return { ok: false, error: why };
  // Deplo's own no is already undone: whoever asked hears it now.
  if (asked && !now.job && now.error_code)
    return {
      ok: false,
      error: {
        code: now.error_code as Refusal["code"],
        owner: now.error_owner ?? "provider",
        message: now.error_message ?? "",
      },
    };
  return ok(now);
}

/** Null keeps the product, or the extras, it has. */
export const changePlan = (
  service: ServiceRow,
  product: ProductRow | null,
  addons: Addons | null,
  budget: Budget,
): Promise<Result<ServiceRow>> =>
  begin(service, budget, async (run) => {
    const { state } = run.service;
    return state === "active" || state === "suspended"
      ? preparePlan(run, product, addons)
      : closedTo(run.service).error;
  });

/** Moves a single app to another server. It answers at once: the copy takes minutes. */
export const move = (
  service: ServiceRow,
  serverId: string,
  budget: Budget,
): Promise<Result<ServiceRow>> =>
  begin(service, budget, async (run) =>
    run.service.job === "plan"
      ? beingWorkedOn().error
      : prepareMove(run, serverId),
  );
