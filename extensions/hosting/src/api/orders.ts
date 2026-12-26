import { advance, findRoom, retry, shortName } from "../engine";
import { randomId, sha256 } from "../shared/crypto";
import { type Budget, call } from "../shared/host";
import { soldBy } from "../shared/service";
import { insert, one, settings } from "../shared/store";
import {
  type IntegrationRow,
  LIMIT_NAMES,
  ok,
  type Order,
  type ProductRow,
  type Result,
  refuse,
  type ServiceRow,
} from "../shared/types";
import { readOrder } from "./body";
import { type Asked, type Reply, reply, viewService } from "./view";

const PRODUCT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Who has a product keeps it, and its extras, after it is retired. */
export async function onSale(
  id: string,
  has?: string,
): Promise<Result<ProductRow>> {
  const product = PRODUCT_ID.test(id) ? await one("products", { id }) : null;
  return product && (product.active || id === has)
    ? ok(product)
    : refuse(
        "product_not_found",
        "provider",
        `The product ${id.slice(0, 64)} does not exist. Create it in Products or check the name in the billing.`,
      );
}

/** What makes two requests the same order: not the customer's name, email and language. */
const hashOf = ({ product, customer, addons, domain }: Order) =>
  sha256(
    JSON.stringify([
      product,
      customer.id,
      Object.entries(addons).sort(([a], [b]) => (a < b ? -1 : 1)),
      domain,
    ]),
  );

export async function createService(asked: Asked): Promise<Reply> {
  const order = readOrder(asked.request.body);
  if (!order.ok) return order;
  asked.id = order.value.order_id;
  const placed = await place(asked.integration, order.value, asked.budget);
  if (!placed.ok) return placed;
  const { state } = placed.value;
  return reply(
    await viewService(placed.value),
    state === "provisioning" ? 202 : 200,
  );
}

/** Null when another request started it first: the next look says with which data. */
async function startAgain(
  failed: ServiceRow,
  bought: Partial<ServiceRow> & { request_hash: string },
  budget: Budget,
): Promise<Result<ServiceRow> | null> {
  const started = await retry(failed, bought);
  if (!started.ok)
    return started.error.code === "not_in_this_state" ? null : started;
  return started.value.request_hash === bought.request_hash
    ? ok(await advance(started.value, budget))
    : null;
}

async function place(
  { id: integration_id }: IntegrationRow,
  order: Order,
  budget: Budget,
): Promise<Result<ServiceRow>> {
  const { order_id } = order;
  const request_hash = await hashOf(order);
  const conflict = () =>
    refuse(
      "order_conflict",
      "billing",
      `Order ${order_id} already exists with other data: another product, customer, extras or domain.`,
    );
  // Again only when another run wrote the same customer or order between a reading and a writing.
  for (let attempt = 0; attempt < 3; attempt++) {
    const key = { integration_id, order_id };
    const known = await one("services", key);
    const same = known?.request_hash === request_hash;
    if (known && known.state !== "failed") return same ? ok(known) : conflict();
    const { id: billing_id, name, email, locale } = order.customer;
    const customer = await one("customers", { integration_id, billing_id });
    if (known && known.customer_id !== customer?.id) return conflict();
    if (customer?.user_id) {
      const user = await call("users.read", { userId: customer.user_id });
      if (user?.staff) return staffAccount();
    }
    if (known && same) {
      const done = await startAgain(known, { request_hash }, budget);
      if (done) return done;
      continue;
    }

    const product = await onSale(order.product);
    if (!product.ok) return product;
    const recipe = product.value;
    if (order.domain && recipe.mode === "managed")
      return refuse(
        "invalid_value",
        "billing",
        `The product ${recipe.id} has no app to put a domain on. Send the order without the domain: the customer adds domains in Deplo.`,
        { field: "domain" },
      );
    const sold = soldBy(recipe, order.addons);
    if (!sold.ok) return sold;

    const addCustomer = (id: string) =>
      insert("customers", {
        integration_id,
        billing_id,
        id,
        name,
        email,
        locale: locale ?? null,
      });
    if (!customer?.user_id && shortName(customer?.name ?? name).includes("://"))
      return nameUnusable();
    // With an intent on the row, the user may be the one our first order is making.
    if (
      !customer?.user_id &&
      !customer?.user_intent_at &&
      (await call("users.read", { email: customer?.email ?? email }))
    ) {
      if (!customer && !(await addCustomer(randomId("cus")))) continue;
      return emailInUse();
    }

    const bought = {
      request_hash,
      mode: recipe.mode,
      product_id: recipe.id,
      product_name: recipe.name,
      template_slug: recipe.template_slug,
      variant_slug: recipe.variant_slug,
      inputs_json: recipe.inputs_json,
      ...sold.value,
      addons_json: JSON.stringify(order.addons),
      domain: order.domain,
      upgrade_url: recipe.upgrade_url,
    };
    if (known) {
      const done = await startAgain(known, bought, budget);
      if (done) return done;
      continue;
    }

    const room = await findRoom(
      integration_id,
      customer,
      sold.value,
      recipe.mode === "app"
        ? { slug: recipe.template_slug!, variant: recipe.variant_slug }
        : null,
    );
    if (!room.ok) return room;

    const customer_id = customer?.id ?? randomId("cus");
    if (!customer && !(await addCustomer(customer_id))) continue;
    const { maxWaitMinutes } = await settings();
    const now = Date.now();
    const placed = await insert("services", {
      ...key,
      id: randomId("svc"),
      customer_id,
      state: "provisioning",
      ...bought,
      job: "create",
      deadline_at: new Date(now + maxWaitMinutes * 60_000).toISOString(),
      server_id: room.value.serverId,
      created_at: new Date(now).toISOString(),
    });
    if (!placed) continue;
    return ok(await advance({ ...key, job: "create" }, budget));
  }
  return refuse(
    "unavailable",
    "deplo",
    `Order ${order_id} is being written by another request. Send it again as it is.`,
    { retryAfter: 5 },
  );
}

export const nameUnusable = () =>
  refuse(
    "invalid_value",
    "billing",
    "The customer's name cannot be used. Send one line with no web address.",
  );

/** The same words whoever has the email: a customer, another billing's or staff. */
export const emailInUse = () =>
  refuse(
    "email_in_use",
    "provider",
    "The email belongs to a Deplo user who is not linked to this customer. Link them from the customer's page in Hosting > Customers.",
  );

export const staffAccount = () =>
  refuse(
    "staff_account",
    "provider",
    "The account belongs to the provider's staff, so the billing cannot use it.",
  );

export const productView = (p: ProductRow) => ({
  id: p.id,
  name: p.name,
  mode: p.mode,
  app: p.template_slug,
  limits: Object.fromEntries(
    LIMIT_NAMES.filter((l) => p[l] !== null).map((l) => [l, p[l]]),
  ),
  ip: { kind: p.ip_kind, count: p.ip_count },
  addons: JSON.parse(p.addons_json),
  upgrade_url: p.upgrade_url,
});
