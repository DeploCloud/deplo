import { sha256 } from "./crypto";
import { toApiService } from "./service";
import { all, insert, one } from "./store";
import type { CallbackType, ServiceRow } from "./types";

const DAY_MS = 24 * 3600_000;

interface Extra {
  activation_url?: string | null;
  warning?: { resource: "disk" | "backup"; used_mb: number; sold_mb: number };
}

/**
 * Tells the billing about a service. `cause` names what happened: the same one twice is one callback.
 */
export async function queueCallback(
  service: ServiceRow,
  type: Exclude<CallbackType, "connection.test">,
  cause: string,
  extra: Extra = {},
): Promise<void> {
  const [integration, customer, ips] = await Promise.all([
    one("integrations", { id: service.integration_id }),
    one("customers", { id: service.customer_id }),
    all("service_ips", { service_id: service.id }),
  ]);
  // Its billing asks by itself: a notice nobody can receive would be a problem that is not there.
  if (integration && !integration.callback_url) return;
  if (!customer) throw new Error("a service without its customer");
  const id = await sha256(JSON.stringify([service.id, type, cause]));
  const now = Date.now();
  const created_at = new Date(now).toISOString();
  await insert("callbacks", {
    id,
    integration_id: service.integration_id,
    service_id: service.id,
    type,
    body: JSON.stringify({
      id,
      type,
      created_at,
      service: toApiService(service, customer, ips),
      ...(type === "service.ready" ? { activation_url: null } : {}),
      ...extra,
    }),
    state: "queued",
    created_at,
    expires_at: new Date(now + DAY_MS).toISOString(),
  });
}
