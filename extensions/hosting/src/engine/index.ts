export { advance, retry, runAdvance, wake } from "./advance";
export { findRoom, type Room, type TemplateRef } from "./room";
export { teamName } from "./run";

import type { Budget } from "../shared/host";
import {
  type Addons,
  type LifecycleOp,
  ok,
  type ProductRow,
  type Result,
  type ServiceRow,
  type State,
} from "../shared/types";

const AFTER: Record<LifecycleOp, State> = {
  suspend: "suspended",
  reactivate: "active",
  close: "closing",
  cancel_close: "suspended",
};
/** What `by: "staff"` does reaches the billing as `service.state_changed`; what the billing asked does not. */
export async function lifecycle(
  service: ServiceRow,
  op: LifecycleOp,
  _opts: { by: "billing" | "staff"; payUrl?: string | null },
): Promise<Result<ServiceRow>> {
  return ok({ ...service, state: AFTER[op] });
}

/** Null keeps the product, or the extras, it has. */
export async function changePlan(
  service: ServiceRow,
  _product: ProductRow | null,
  _addons: Addons | null,
  _budget: Budget,
): Promise<Result<ServiceRow>> {
  return ok(service);
}

export async function move(
  service: ServiceRow,
  _serverId: string,
  _budget: Budget,
): Promise<Result<ServiceRow>> {
  return ok(service);
}

export async function runReconcile(_budget: Budget): Promise<void> {}
