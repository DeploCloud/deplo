import type {
  Caller,
  InstanceUser,
  UserExport,
} from "@deplocloud/sdk/manifest";
import { sendActivation } from "../activation";
import { attempt, call } from "../shared/host";
import { logStaff } from "../shared/log";
import { all, one, update } from "../shared/store";
import {
  type ActivationSent,
  type CustomerRow,
  type Fn,
  ok,
  type Page,
  refuse,
  type ServiceRow,
} from "../shared/types";
import {
  byId,
  lifecycleAs,
  search,
  type ServiceShown,
  shown,
} from "./services";

/** `billing` is the name of the integration that sent them. */
export type CustomerListed = CustomerRow & { billing: string };

export interface CustomerCard {
  customer: CustomerRow;
  services: ServiceShown[];
  /** Null when Deplo has no user for them, or no longer. */
  user: InstanceUser | null;
  /** `sends_link`: the billing sends the activation link, not Deplo. */
  billing: { name: string; sends_link: boolean };
  /** How long a closed service is kept. */
  graceDays: number;
  /** What the person who asks may do. */
  may: { manage: boolean; services: boolean };
}

/** The first piece has everything; the next ones only more activity. */
export type ExportPart = { activity: unknown[] } & Record<string, unknown>;

const SERVICES_SHOWN = 200;
const HOUR_MS = 3600_000;

/** As the staff log names them: an id says nothing to who reads. */
const nameOf = (c: CustomerRow) => `${c.name} (${c.billing_id})`;

const notFound = () =>
  refuse("customer_not_found", "provider", "There is no such customer.");

const list: Fn<
  { search?: string; page: number },
  Page<CustomerListed>
> = async ({ search: text, page }) => {
  const [found, billings] = await Promise.all([
    search("customers", ["name", "email", "billing_id"], text, page),
    all("integrations", undefined, { columns: ["id", "name"] }),
  ]);
  const names = new Map(billings.map((b) => [b.id, b.name]));
  // Deplo does not tell when a customer chooses a password. Not saved here: a run has 100 calls, a page 50 rows.
  const activated = await Promise.all(
    found.rows.map(async (c) => {
      if (c.activated || !c.user_id) return c.activated;
      const user = await attempt("users.read", { userId: c.user_id });
      return !!user.value?.activated;
    }),
  );
  return ok({
    ...found,
    rows: found.rows.map((c, i) => ({
      ...c,
      activated: activated[i],
      billing: names.get(c.integration_id) ?? "",
    })),
  });
};

const userOf = (c: CustomerRow) =>
  c.user_id ? call("users.read", { userId: c.user_id }) : null;

const setCustomer = (c: CustomerRow, set: Partial<CustomerRow>) =>
  update(
    "customers",
    { integration_id: c.integration_id, billing_id: c.billing_id },
    set,
  );

const read: Fn<{ id: string }, CustomerCard> = async ({ id }, who) => {
  const customer = await byId("customers", id);
  if (!customer) return notFound();
  const [user, services, integration, { graceDays }] = await Promise.all([
    userOf(customer),
    // shortcut: the newest 200 services of a customer; a reseller with more finds them in Services.
    all(
      "services",
      { customer_id: customer.id },
      {
        orderBy: [{ column: "created_at", direction: "desc" }],
        limit: SERVICES_SHOWN,
      },
    ),
    one("integrations", { id: customer.integration_id }),
    call("hosting.settings.write", { op: "read" }),
  ]);
  // Deplo does not tell when a customer chooses a password: the card is where staff look for it.
  if (user && user.activated !== customer.activated) {
    customer.activated = user.activated;
    await setCustomer(customer, { activated: user.activated });
  }
  const may = (name: string) =>
    !!who?.permissions.includes(`ext.hosting.${name}`);
  return ok({
    customer,
    services: (services as ServiceRow[]).map(shown),
    user,
    billing: {
      name: integration?.name ?? "",
      sends_link: integration?.activation_by === "billing",
    },
    graceDays,
    may: { manage: may("manage_customers"), services: may("view_services") },
  });
};

const staffAccount = (field?: string) =>
  refuse(
    "staff_account",
    "provider",
    "This account belongs to the staff, not to a customer.",
    { field },
  );

const sendLink: Fn<{ id: string }, ActivationSent> = async ({ id }, who) => {
  const customer = await byId("customers", id);
  if (!customer) return notFound();
  const user = await userOf(customer);
  if (!user)
    return refuse(
      "user_not_found",
      "provider",
      "The customer has no account yet. Link an existing user, or create the service again.",
    );
  if (user.staff) return staffAccount();
  if (user.activated)
    return refuse(
      "customer_activated",
      "provider",
      "The customer already chose a password.",
    );
  const integration = await one("integrations", {
    id: customer.integration_id,
  });
  if (!integration)
    return refuse(
      "integration_not_found",
      "provider",
      "The integration of this customer does not exist.",
    );
  const sent = await sendActivation(customer, integration);
  if (sent.ok) {
    await setCustomer(customer, {
      activation_expires_at: sent.value.expires_at,
    });
    await logStaff(who, "customers.send_link", nameOf(customer));
  }
  return sent;
};

const linkUser: Fn<{ id: string; email: string }, null> = async (
  { id, email },
  who,
) => {
  const field = "email";
  const customer = await byId("customers", id);
  if (!customer) return notFound();
  const address = String(email ?? "").trim();
  if (address.length > 320 || !/^[^\s@]+@[^\s@]+$/.test(address))
    return refuse("invalid_value", "provider", "This is not an email.", {
      field,
    });
  const user = await call("users.read", { email: address });
  if (!user)
    return refuse(
      "user_not_found",
      "provider",
      "Nobody has this email. Check how it is written.",
      { field },
    );
  if (user.staff) return staffAccount(field);
  if (customer.user_id === user.userId) return ok(null);
  if (await userOf(customer))
    return refuse(
      "not_in_this_state",
      "provider",
      "The customer already has an account. Reload the page.",
    );
  if (
    await one("customers", {
      integration_id: customer.integration_id,
      user_id: user.userId,
    })
  )
    return refuse(
      "user_already_linked",
      "provider",
      "This user is already linked to another customer of the same billing.",
      { field },
    );
  await setCustomer(customer, {
    user_id: user.userId,
    activated: user.activated,
  });
  await logStaff(who, "customers.link_user", nameOf(customer), user.name);
  return ok(null);
};

const parse = (json: string) => JSON.parse(json) as unknown;

const exportedService = (s: ServiceRow) => ({
  order: s.order_id,
  product: s.product_name,
  kind: s.mode,
  extras: parse(s.addons_json),
  state: s.state,
  app: s.app_name,
  // The name alone: no link leaves with the file.
  address: s.url?.replace(/^https?:\/\//, "").replace(/[/?#].*$/, "") ?? null,
  domain: s.domain,
  created_at: s.created_at,
  ready_at: s.ready_at,
  suspended_at: s.suspended_at,
  delete_after: s.delete_after,
  deleted_at: s.deleted_at,
});

/** One line for each export, however many pages: a read that starts from the middle has its own. */
async function logExport(
  who: Caller | undefined,
  target: string,
  cursor?: string,
) {
  const action = "customers.export";
  const begun =
    cursor &&
    (await one("staff_actions", {
      target,
      action,
      user_id: who?.userId ?? null,
      at: { gt: new Date(Date.now() - HOUR_MS).toISOString() },
    }));
  if (!begun) await logStaff(who, action, target);
}

/** `part` is a piece of the file; the page asks again until `cursor` is null. */
const exportData: Fn<
  { id: string; cursor?: string },
  { part: ExportPart; cursor: string | null }
> = async ({ id, cursor }, who) => {
  const customer = await byId("customers", id);
  if (!customer) return notFound();
  let user: UserExport | null = null;
  if (customer.user_id) {
    const got = await attempt("users.export", {
      userId: customer.user_id,
      ...(cursor ? { cursor } : {}),
    });
    if (got.value) user = got.value;
    // The account is gone and the rest is still theirs.
    else if (got.code !== "NOT_FOUND")
      return refuse(
        "unavailable",
        "deplo",
        "The data could not be read. Try again in a minute.",
      );
  }
  const activity = user?.activity ?? [];
  const next = user?.cursor ?? null;
  if (cursor) {
    await logExport(who, nameOf(customer), cursor);
    return ok({ part: { activity }, cursor: next });
  }
  const [services, integration] = await Promise.all([
    all(
      "services",
      { customer_id: customer.id },
      { orderBy: [{ column: "created_at", direction: "desc" }] },
    ),
    one("integrations", { id: customer.integration_id }),
  ]);
  await logExport(who, nameOf(customer));
  return ok({
    part: {
      exported_at: new Date().toISOString(),
      customer: {
        number: customer.billing_id,
        billing: integration?.name ?? null,
        name: customer.name,
        email: customer.email,
        language: customer.locale,
        activated: customer.activated,
        since: customer.created_at,
      },
      services: (services as ServiceRow[]).map(exportedService),
      account: user?.account ?? null,
      teams: user?.teams ?? [],
      addresses: user?.addresses ?? [],
      activity,
    },
    cursor: next,
  });
};

export const functions = {
  "customers.list": list,
  "customers.read": read,
  "customers.send_link": sendLink,
  "customers.link_user": linkUser,
  "customers.lifecycle": lifecycleAs("customers.lifecycle"),
  "customers.export": exportData,
};
