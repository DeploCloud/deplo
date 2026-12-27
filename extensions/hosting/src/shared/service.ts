import { call } from "./host";
import {
  ADDON_NAMES,
  type Addons,
  type ApiService,
  type CustomerRow,
  LIMIT_NAMES,
  ok,
  type ProductRow,
  rangeOf,
  type Result,
  refuse,
  type ServiceIpRow,
  type ServiceRow,
  type Sold,
} from "./types";

const MAX_INTEGER = 2 ** 31 - 1;
const isQuantity = (n: unknown) =>
  Number.isInteger(n) && (n as number) > 0 && (n as number) <= MAX_INTEGER;

/** What a service of this product gives, with these extras on top. */
export function soldBy(product: ProductRow, addons: Addons): Result<Sold> {
  const sells: string[] = JSON.parse(product.addons_json);
  for (const [name, quantity] of Object.entries(addons)) {
    if (!sells.includes(name) || !ADDON_NAMES.includes(name as never))
      return refuse(
        "addon_not_available",
        "provider",
        `The product "${product.id}" does not sell the extra "${name}". Add it to the product, or remove it from the order.`,
      );
    if (!isQuantity(quantity))
      return refuse(
        "invalid_value",
        "billing",
        `The extra "${name}" needs a whole number above zero.`,
      );
  }
  const sold = {
    ip_kind: product.ip_kind,
    ip_count: product.ip_count,
  } as Sold;
  for (const name of LIMIT_NAMES) {
    const extra = addons[name];
    sold[name] = extra ? (product[name] ?? 0) + extra : product[name];
    const [min, max] = rangeOf(product.mode, name);
    if (extra && (sold[name]! < min || sold[name]! > max))
      return refuse(
        "invalid_value",
        "billing",
        `With the extra "${name}" the service would have ${sold[name]}, and Deplo takes from ${min} to ${max}.`,
      );
  }
  const ips = addons.dedicated_ips;
  if (ips) {
    sold.ip_count = product.ip_kind === "dedicated" ? sold.ip_count + ips : ips;
    sold.ip_kind = "dedicated";
  }
  return ok(sold);
}

let panel = "https://localhost";

/** Reads the panel's address, which `staffUrl` needs: run before every handler, a billing's once its key passed. */
export async function loadPanel(): Promise<void> {
  panel = (await call("hosting.settings.write", { op: "read" })).panelUrl;
}

/** `customerId` is customers.id: two billings may have the same number. */
export const staffUrl = (customerId: string) =>
  `${panel}/extensions/hosting/customers?customer=${encodeURIComponent(customerId)}`;

/** The service as the API and the callbacks say it. */
export function toApiService(
  service: ServiceRow,
  customer: CustomerRow,
  ips: ServiceIpRow[],
): ApiService {
  const { state, team_id } = service;
  return {
    order_id: service.order_id,
    customer_id: customer.billing_id,
    state,
    mode: service.mode,
    product: { id: service.product_id, name: service.product_name },
    addons: JSON.parse(service.addons_json),
    domain: service.domain,
    url: service.url,
    ips: [...ips]
      .sort((a, b) => Number(b.main) - Number(a.main))
      .map(({ address, kind }) => ({ address, kind })),
    team:
      team_id === null
        ? null
        : team_id === customer.team_id
          ? customer.team_name
          : service.team_name,
    app: service.app_name,
    staff_url: staffUrl(customer.id),
    error:
      state === "failed"
        ? {
            code: service.error_code ?? "unavailable",
            message: service.error_message ?? "",
            owner: service.error_owner ?? "deplo",
          }
        : null,
    created_at: service.created_at,
    ready_at: service.ready_at,
    suspended_at: service.suspended_at,
    delete_after: service.delete_after,
    deleted_at: service.deleted_at,
  };
}
