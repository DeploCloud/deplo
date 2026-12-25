import type { WebhookRequest } from "@deplocloud/sdk/manifest";
import type { Budget } from "../shared/host";
import { toApiService } from "../shared/service";
import { all, one } from "../shared/store";
import {
  type ApiService,
  type CustomerRow,
  type IntegrationRow,
  ok,
  type Result,
  refuse,
  type ServiceIpRow,
  type ServiceRow,
} from "../shared/types";
import { isBillingId } from "./body";

/** One request of a billing whose key is good. */
export interface Asked {
  request: WebhookRequest;
  integration: IntegrationRow;
  budget: Budget;
  /** The number in the path; empty when the path has none. */
  id: string;
}
export type Reply = Result<{ status: number; body: unknown }>;
export const reply = (body: unknown, status = 200): Reply =>
  ok({ status, body });

const quoted = (id: string) => (isBillingId(id) ? ` ${id}` : " of this number");

export async function findService({
  integration,
  id,
}: Asked): Promise<Result<ServiceRow>> {
  const row = isBillingId(id)
    ? await one("services", { integration_id: integration.id, order_id: id })
    : null;
  return row
    ? ok(row)
    : refuse(
        "service_not_found",
        "billing",
        `There is no service for order${quoted(id)}.`,
      );
}

export async function findCustomer({
  integration,
  id,
}: Asked): Promise<Result<CustomerRow>> {
  const row = isBillingId(id)
    ? await one("customers", { integration_id: integration.id, billing_id: id })
    : null;
  return row
    ? ok(row)
    : refuse(
        "customer_not_found",
        "billing",
        `There is no customer${quoted(id)}.`,
      );
}

export async function customerOf(service: ServiceRow): Promise<CustomerRow> {
  const customer = await one("customers", {
    integration_id: service.integration_id,
    id: service.customer_id,
  });
  if (!customer) throw new Error("a service without its customer");
  return customer;
}

/** Reads the customer again: the engine may have just made the team. */
export async function viewService(service: ServiceRow): Promise<ApiService> {
  const [customer, ips] = await Promise.all([
    customerOf(service),
    all("service_ips", { service_id: service.id }),
  ]);
  return toApiService(service, customer, ips);
}

const FEW = 30;
const ROWS = 1000;

/** The addresses of these services, in few calls even when they are many: a run has 100. */
async function addressesOf(ids: string[]): Promise<ServiceIpRow[]> {
  if (ids.length <= FEW)
    return (
      await Promise.all(ids.map((id) => all("service_ips", { service_id: id })))
    ).flat();
  // The storage has no "in": the rows between the first id and the last, and the others are dropped.
  const sorted = [...ids].sort();
  const range = { gte: sorted[0], lte: sorted[sorted.length - 1] };
  const ours = new Set(ids);
  const found: ServiceIpRow[] = [];
  for (let offset = 0; ; offset += ROWS) {
    const page = await all(
      "service_ips",
      { service_id: range },
      {
        orderBy: [{ column: "service_id" }, { column: "address" }],
        limit: ROWS,
        offset,
      },
    );
    found.push(...page.filter((row) => ours.has(row.service_id)));
    if (page.length < ROWS) return found;
  }
}

/** Newest first, the deleted ones included. */
export async function servicesOf(customer: CustomerRow): Promise<ApiService[]> {
  // shortcut: the newest 1000 services of one customer, page the API when somebody has more.
  const services = await all(
    "services",
    { integration_id: customer.integration_id, customer_id: customer.id },
    {
      orderBy: [
        { column: "created_at", direction: "desc" },
        { column: "id", direction: "desc" },
      ],
      limit: ROWS,
    },
  );
  const ips = await addressesOf(services.map((s) => s.id));
  return services.map((s) =>
    toApiService(
      s,
      customer,
      ips.filter((ip) => ip.service_id === s.id),
    ),
  );
}
