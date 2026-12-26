import type { Caller } from "@deplocloud/sdk/manifest";
import { randomId } from "./crypto";
import { codeOf } from "./host";
import { insert, type New, one, update } from "./store";
import type { ServiceRow } from "./types";

// A log that fails never stops what it tells about.
const swallow = (what: string) => (e: unknown) =>
  console.error(`${what}: ${codeOf(e)}`);

/** As the staff log names a service: an id says nothing to who reads. */
export const serviceNamed = (s: ServiceRow) =>
  `${s.product_name} (${s.order_id})`;

/** Never a key, a link or the text of an email in `detail`. The same `id` twice is one row. */
export async function logStaff(
  who: Caller | undefined,
  action: string,
  target: string | null,
  detail: string | null = null,
  id = randomId("act"),
): Promise<void> {
  await insert("staff_actions", {
    id,
    user_id: who?.userId ?? null,
    user_name: who?.name ?? null,
    action,
    target,
    detail,
  }).catch(swallow("staff log"));
}

/** One row a request; those that share an `id` are counted in one, as the last of them. Never a key or a body. */
export async function logRequest(
  row: Omit<New<"billing_requests">, "id"> & { id?: string },
): Promise<void> {
  const id = row.id ?? randomId("req");
  const write = async () => {
    if (await insert("billing_requests", { ...row, id })) return;
    const { count } = (await one("billing_requests", { id }))!;
    await update("billing_requests", { id }, { ...row, count: count + 1 });
  };
  await write().catch(swallow("request log"));
}
