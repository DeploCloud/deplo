import type { InstanceOutputs } from "@deplocloud/sdk/manifest";
import { sendActivation } from "../activation";
import { readTeam } from "../engine";
import { type Budget, call, codeOf } from "../shared/host";
import { staffUrl } from "../shared/service";
import { all, one, update } from "../shared/store";
import {
  type CustomerRow,
  type Refusal,
  refuse,
  type ServiceRow,
} from "../shared/types";
import { readCustomerUpdate } from "./body";
import { emailInUse, staffAccount } from "./orders";
import {
  type Asked,
  findCustomer,
  type Reply,
  reply,
  servicesOf,
} from "./view";

type User = NonNullable<InstanceOutputs["users.read"]>;
type Refused = { ok: false; error: Refusal };

const activated = () =>
  refuse(
    "customer_activated",
    "billing",
    "The customer already activated the account.",
  );

const noAccount = () =>
  refuse(
    "customer_not_found",
    "billing",
    "This customer has no account in Deplo.",
  );

const keyOf = ({ integration_id, billing_id }: CustomerRow) => ({
  integration_id,
  billing_id,
});

/** The customer's account as it is now, or null when there is none. */
export async function accountOf(customer: CustomerRow): Promise<User | null> {
  if (!customer.user_id) return null;
  const user = await call("users.read", { userId: customer.user_id });
  if (user && user.activated !== customer.activated)
    await update("customers", keyOf(customer), { activated: user.activated });
  return user;
}

const answer = async (customer: CustomerRow, user: User | null) =>
  reply({
    id: customer.billing_id,
    name: customer.name,
    email: customer.email,
    locale: customer.locale ?? "en",
    activated: user?.activated ?? false,
    staff_url: staffUrl(customer.id),
    services: await servicesOf(customer),
  });

export async function readCustomer(asked: Asked): Promise<Reply> {
  const customer = await findCustomer(asked);
  if (!customer.ok) return customer;
  return answer(customer.value, await accountOf(customer.value));
}

const isPreparing = async ({ integration_id, id }: CustomerRow) =>
  !!(await one("services", {
    integration_id,
    customer_id: id,
    state: "provisioning",
  }));
const notReady = () =>
  refuse(
    "service_not_ready",
    "billing",
    "Deplo is still preparing the customer's account. Try again when the service is active.",
  );

export async function activationLink(asked: Asked): Promise<Reply> {
  const found = await findCustomer(asked);
  if (!found.ok) return found;
  const customer = found.value;
  const user = await accountOf(customer);
  if (!user) return (await isPreparing(customer)) ? notReady() : noAccount();
  if (user.staff) return staffAccount();
  if (user.activated) return activated();
  const sent = await sendActivation(customer, asked.integration);
  return sent.ok ? reply(sent.value) : sent;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** At most `max` characters as Deplo counts them, with no half of one at the end. */
const cut = (name: string, max = 100) =>
  name
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trim();

export async function updateCustomer(asked: Asked): Promise<Reply> {
  const read = readCustomerUpdate(asked.request.body);
  if (!read.ok) return read;
  const given = read.value;
  const found = await findCustomer(asked);
  if (!found.ok) return found;
  const customer = found.value;
  const user = await accountOf(customer);
  if (user?.staff) return staffAccount();

  const { name, locale, email } = given;
  const has = user?.email ?? customer.email;
  const newEmail = email !== undefined && !same(email, has);
  if (newEmail && user?.activated && !same(email, customer.email))
    return activated();
  const moves = newEmail && !user?.activated;
  if (moves) {
    // The engine finds an account it may have just made by this email.
    if (!user && customer.user_intent_at && (await isPreparing(customer)))
      return notReady();
    // Whoever changes it gets the next activation link, and with it what the other billing sold.
    if (
      user &&
      (await one("customers", {
        user_id: user.userId,
        integration_id: { ne: customer.integration_id },
      }))
    )
      return refuse(
        "customer_shared",
        "provider",
        "The customer is also of another billing and has not activated the account yet, so no billing can change the email.",
      );
    const owner = await call("users.read", { email });
    if (owner && owner.userId !== user?.userId) return emailInUse();
  }

  if (user) {
    const set = {
      ...(name !== undefined && cut(name) !== user.name && { name: cut(name) }),
      ...(locale !== undefined && locale !== user.locale && { locale }),
      ...(moves && { email }),
    };
    const refused = Object.keys(set).length
      ? await changeAccount(user.userId, set)
      : null;
    if (refused) return refused;
  }
  if (name !== undefined && name !== customer.name) {
    const refused = await renameTeams(customer, name, asked.budget);
    if (refused) return refused;
  }
  // Last: until here, the same request finds the old name and ends what a dead run left.
  await update("customers", keyOf(customer), {
    ...given,
    ...(moves && !user && { user_intent_at: null }),
  });
  return answer((await one("customers", keyOf(customer)))!, user);
}

async function changeAccount(
  userId: string,
  set: { name?: string; locale?: User["locale"] & string; email?: string },
): Promise<Refused | null> {
  try {
    await call("users.update", { userId, ...set });
    return null;
  } catch (e) {
    // Deplo has one code for many reasons: the account as it is now says which.
    const now = await call("users.read", { userId });
    if (!now) return noAccount();
    if (now.staff) return staffAccount();
    if (set.email && now.activated) return activated();
    if (codeOf(e) === "CONFLICT") return emailInUse();
    if (codeOf(e) === "BAD_INPUT" && set.name)
      return refuse(
        "invalid_value",
        "billing",
        "The customer's name cannot be used. Send one line with no web address.",
      );
    throw e;
  }
}

/** The team's name with the customer's new one, whether or not a dead run already gave it. */
function renamed(team: string, was: string, is: string): string | null {
  // The longer first: "Mario" is also how "Mario Rossi apps" begins.
  const begins = [cut(was), cut(is)]
    .sort((a, b) => b.length - a.length)
    .find((name) => team.startsWith(name));
  if (begins === undefined) return null;
  const rest = team.slice(begins.length);
  return cut(is, 100 - rest.length) + rest;
}

const RENAMES_PER_RUN = 20;

/** Only the teams that still have the last name we gave them. */
async function renameTeams(
  customer: CustomerRow,
  name: string,
  budget: Budget,
): Promise<Refused | null> {
  const managed = await all("services", {
    integration_id: customer.integration_id,
    customer_id: customer.id,
    mode: "managed",
  });
  const gone: ServiceRow["state"][] = ["deleted", "failed"];
  const teams = [
    {
      ...customer,
      save: (team_name: string) =>
        update("customers", keyOf(customer), { team_name }),
    },
    ...managed
      .filter((s) => !gone.includes(s.state))
      .map((s) => ({
        ...s,
        save: (team_name: string) =>
          update(
            "services",
            { integration_id: s.integration_id, order_id: s.order_id },
            { team_name },
          ),
      })),
  ];
  let done = 0;
  for (const { team_id, team_name, save } of teams) {
    if (!team_id || !team_name) continue;
    const next = renamed(team_name, customer.name, name);
    if (next === null || next === team_name) continue;
    if (done++ >= RENAMES_PER_RUN || !budget.has(1_500))
      return refuse(
        "unavailable",
        "deplo",
        "The customer has many teams and not all have the new name yet. Send the request again as it is.",
        { retryAfter: 1 },
      );
    const team = await readTeam(team_id);
    // A lost answer: the team has the new name and our row does not.
    if (team && (team.name === team_name || team.name === next)) {
      if (team.name !== next)
        await call("teams.rename", { teamId: team_id, name: next });
      await save(next);
    }
  }
  return null;
}
