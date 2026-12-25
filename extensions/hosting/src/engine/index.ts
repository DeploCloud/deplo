import { type Budget, call } from "../shared/host";
import {
  type Addons,
  type CustomerRow,
  type LifecycleOp,
  ok,
  type ProductRow,
  type Result,
  refuse,
  type ServiceRow,
  type Sold,
  type State,
} from "../shared/types";

export interface Room {
  serverId: string;
  /** The free dedicated addresses to take there; none for a shared one. */
  addresses: string[];
}
/** The App a single app installs. */
export interface TemplateRef {
  slug: string;
  variant: string | null;
}

export async function findRoom(
  _integrationId: string,
  _customer: CustomerRow | null,
  _sold: Sold,
  _template: TemplateRef | null,
): Promise<Result<Room>> {
  const [server] = await call("servers.capacity", {});
  return server
    ? ok({ serverId: server.serverId, addresses: [] })
    : refuse("no_capacity", "provider", "There is no server to sell on.");
}

/** As many steps of its job as fit in the time left; safe to call at any time. */
export async function advance(
  service: ServiceRow,
  _budget: Budget,
): Promise<ServiceRow> {
  return service;
}

/** The App of a service changed: its job goes on at the next run. */
export async function wake(_appId: string): Promise<void> {}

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

/** Creates a failed service again: staff ask it, and so does a repeated order. */
export async function retry(service: ServiceRow): Promise<Result<ServiceRow>> {
  return ok({ ...service, state: "provisioning" });
}

export async function move(
  service: ServiceRow,
  _serverId: string,
  _budget: Budget,
): Promise<Result<ServiceRow>> {
  return ok(service);
}

export async function runAdvance(_budget: Budget): Promise<void> {}
export async function runReconcile(_budget: Budget): Promise<void> {}
