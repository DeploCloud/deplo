import { changePlan, lifecycle } from "../engine";
import { call, codeOf } from "../shared/host";
import { all, one, update } from "../shared/store";
import {
  ok,
  type Refusal,
  type Result,
  refuse,
  type ServiceRow,
  type State,
} from "../shared/types";
import { usageOf } from "../usage";
import { isBillingId, readPlan, readSuspend } from "./body";
import {
  accountOf,
  activationLink,
  readCustomer,
  staffAccount,
  updateCustomer,
} from "./customers";
import { createService, onSale, productView } from "./orders";
import {
  type Asked,
  customerOf,
  findService,
  type Reply,
  reply,
  servicesOf,
  viewService,
} from "./view";

/** Why a service in this state does not take the request: the table of openapi.yaml. */
function refusedIn({ state, order_id }: ServiceRow): {
  ok: false;
  error: Refusal;
} {
  switch (state) {
    case "provisioning":
      return refuse(
        "service_not_ready",
        "billing",
        `Deplo is still preparing order ${order_id}. Try again when it is active.`,
      );
    case "failed":
      return refuse(
        "service_failed",
        "provider",
        `The creation of order ${order_id} failed. Create it again, or retry it in Hosting > Services.`,
      );
    case "closing":
    case "deleted":
      return refuse(
        "service_closed",
        "billing",
        `Order ${order_id} is closed.`,
      );
    default:
      return refuse(
        "service_not_closing",
        "billing",
        `Order ${order_id} is not closing: there is nothing to cancel.`,
      );
  }
}

/**
 * Changes a service in one of these states. What it already is goes to the engine too: a request
 * repeated after a lost answer ends the work, and changes nothing when there is none left.
 */
async function change(
  asked: Asked,
  states: State[],
  run: (service: ServiceRow) => Promise<Result<ServiceRow>>,
): Promise<Reply> {
  const found = await findService(asked);
  if (!found.ok) return found;
  const service = found.value;
  if (!states.includes(service.state)) return refusedIn(service);
  if (service.job === "move")
    return refuse(
      "service_moving",
      "provider",
      `Staff are moving order ${service.order_id} to another server. Try again when they are done.`,
    );
  const done = await run(service);
  return done.ok ? reply(await viewService(done.value)) : done;
}

const by = "billing" as const;

async function suspend(asked: Asked): Promise<Reply> {
  const body = readSuspend(asked.request.body);
  if (!body.ok) return body;
  return change(asked, ["active", "suspended"], (s) =>
    lifecycle(s, "suspend", { by, ...body.value }),
  );
}

const unsuspend = (asked: Asked) =>
  change(asked, ["active", "suspended"], (s) =>
    lifecycle(s, "reactivate", { by }),
  );

const terminate = (asked: Asked) =>
  change(
    asked,
    ["active", "suspended", "closing", "deleted", "failed"],
    async (s) => {
      if (s.state === "deleted") return ok(s);
      if (s.state !== "failed") return lifecycle(s, "close", { by });
      // The cleanup already took everything away: only the order is left to close.
      const set = {
        state: "deleted" as const,
        deleted_at: new Date().toISOString(),
      };
      const { integration_id, order_id } = s;
      const count = await update(
        "services",
        { integration_id, order_id, state: "failed" },
        set,
      );
      return count
        ? ok({ ...s, ...set })
        : refusedIn({ ...s, state: "provisioning" });
    },
  );

const cancelTermination = (asked: Asked) =>
  change(asked, ["suspended", "closing"], (s) =>
    lifecycle(s, "cancel_close", { by }),
  );

async function newPlan(asked: Asked): Promise<Reply> {
  const body = readPlan(asked.request.body);
  if (!body.ok) return body;
  const { product, addons } = body.value;
  return change(asked, ["active", "suspended"], async (s) => {
    const sale =
      product === null ? ok(null) : await onSale(product, s.product_id);
    return sale.ok ? changePlan(s, sale.value, addons, asked.budget) : sale;
  });
}

async function loginLink(asked: Asked): Promise<Reply> {
  const found = await findService(asked);
  if (!found.ok) return found;
  const service = found.value;
  if (service.state !== "active" && service.state !== "suspended")
    return refusedIn(service);
  const user = await accountOf(await customerOf(service));
  if (!user)
    return refuse(
      "customer_not_found",
      "provider",
      `The customer of order ${service.order_id} has no account in Deplo any more. Link one from the customer's page in Hosting > Customers.`,
    );
  if (user.staff) return staffAccount();
  try {
    const { url, expiresAt } = await call("users.login_link", {
      userId: user.userId,
      ...(service.mode === "app"
        ? { appId: service.app_id! }
        : { teamId: service.team_id! }),
    });
    return reply({ url, expires_at: expiresAt });
  } catch (e) {
    const noAccess = (why: string) =>
      refuse("customer_no_access", "provider", why);
    switch (codeOf(e)) {
      case "FORBIDDEN":
        return noAccess(
          "The customer's account is suspended in Deplo. Reactivate it in Users.",
        );
      case "NOT_FOUND":
        return refuse(
          "service_closed",
          "billing",
          `The App or the team of order ${service.order_id} is no longer in Deplo.`,
        );
      case "BAD_INPUT":
        return (await call("users.read", { userId: user.userId }))?.staff
          ? staffAccount()
          : noAccess(
              `The customer is no longer a member of the team of order ${service.order_id}. Add them to it again.`,
            );
    }
    throw e;
  }
}

async function serviceUsage(asked: Asked): Promise<Reply> {
  const found = await findService(asked);
  if (!found.ok) return found;
  const [usage] = await usageOf([found.value], asked.budget);
  return reply(usage);
}

const badRequest = (message: string) =>
  refuse("invalid_request", "billing", message);

// Each service is two calls, and a run has 100.
const USAGE_PAGE = 25;

async function listUsage({
  integration,
  request,
  budget,
}: Asked): Promise<Reply> {
  const { cursor } = request.query;
  if (cursor !== undefined && !/^[A-Za-z0-9_]{1,200}$/.test(cursor))
    return badRequest(
      "The cursor is not valid. Send the next_cursor of the page before, or none to start.",
    );
  const inState = (state: State) =>
    all(
      "services",
      {
        integration_id: integration.id,
        state,
        ...(cursor !== undefined && { id: { gt: cursor } }),
      },
      { orderBy: [{ column: "id" }], limit: USAGE_PAGE + 1 },
    );
  const live = (await Promise.all([inState("active"), inState("suspended")]))
    .flat()
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const usage = await usageOf(live.slice(0, USAGE_PAGE), budget);
  return reply({
    usage,
    next_cursor: usage.length < live.length ? live[usage.length - 1].id : null,
  });
}

async function listServices({ integration, request }: Asked): Promise<Reply> {
  const { customer_id } = request.query;
  if (!isBillingId(customer_id))
    return badRequest("Say which customer: /services?customer_id=<number>.");
  const customer = await one("customers", {
    integration_id: integration.id,
    billing_id: customer_id,
  });
  return reply({ services: customer ? await servicesOf(customer) : [] });
}

const ping = async ({ integration: { name, type } }: Asked) =>
  reply({ integration: { name, type }, version: "v1" });

const listProducts = async () =>
  reply({
    products: (
      await all(
        "products",
        { active: true },
        { orderBy: [{ column: "name" }, { column: "id" }] },
      )
    ).map(productView),
  });

const getService = async (asked: Asked): Promise<Reply> => {
  const found = await findService(asked);
  return found.ok ? reply(await viewService(found.value)) : found;
};

/** The operations of openapi.yaml, each by its method and path. */
export const ROUTES: Record<string, (asked: Asked) => Promise<Reply>> = {
  "GET /ping": ping,
  "GET /products": listProducts,
  "POST /services": createService,
  "GET /services": listServices,
  "GET /services/{order_id}": getService,
  "POST /services/{order_id}/suspend": suspend,
  "POST /services/{order_id}/unsuspend": unsuspend,
  "POST /services/{order_id}/terminate": terminate,
  "POST /services/{order_id}/cancel-termination": cancelTermination,
  "POST /services/{order_id}/change-plan": newPlan,
  "POST /services/{order_id}/login-link": loginLink,
  "GET /services/{order_id}/usage": serviceUsage,
  "GET /usage": listUsage,
  "GET /customers/{customer_id}": readCustomer,
  "PATCH /customers/{customer_id}": updateCustomer,
  "POST /customers/{customer_id}/activation-link": activationLink,
};
