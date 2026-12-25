import {
  type Addons,
  LOCALES,
  type Locale,
  ok,
  type Order,
  type Result,
  refuse,
} from "../shared/types";

const bad = (message: string) => refuse("invalid_request", "billing", message);
const unusable = (message: string) =>
  refuse("invalid_value", "billing", message);

type Body = Record<string, unknown>;
const isObject = (v: unknown): v is Body =>
  typeof v === "object" && v !== null && !Array.isArray(v);
/** Something to read, on one line: the storage refuses some control characters, and no field needs one. */
const isText = (v: unknown): v is string =>
  typeof v === "string" &&
  v.trim() !== "" &&
  ![...v].some((c) => c < " " || c === "\x7f");
const isMissing = (v: unknown) => v === undefined || v === "";

const BILLING_ID = /^[A-Za-z0-9._-]{1,64}$/;
export const isBillingId = (v: unknown): v is string =>
  typeof v === "string" && BILLING_ID.test(v);
const ID_FORM = 'text of 1 to 64 letters, digits, ".", "_" or "-"';

// What Deplo itself takes: `DOMAIN_RE` of lib/data/domains, and the email of the SDK's `users.*`.
const EMAIL = /^[^\s@]+@[^\s@]+$/;
const DOMAIN = /^([a-z0-9_]([a-z0-9_-]*[a-z0-9_])?\.)+[a-z]{2,}$/;
// The worker has no URL. No user name before the host: it would hide where the link goes.
const HTTPS =
  /^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(?::(\d{1,5}))?([/?#][!-~]*)?$/i;
function isLink(text: string): boolean {
  const found = text.length <= 2048 ? HTTPS.exec(text) : null;
  return !!found && Number(found[2] ?? 443) <= 65535;
}

function jsonBody(text: string): Result<Body> {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return bad("The body is not JSON.");
  }
  return isObject(body) ? ok(body) : bad("The body is not a JSON object.");
}

interface Person {
  name?: string;
  email?: string;
  locale?: Locale;
}
/** What is given of a customer. */
function readPerson({ name, email, locale }: Body): Result<Person> {
  const person: Person = {};
  if (name !== undefined) {
    if (!isText(name) || [...name.trim()].length > 200)
      return bad("The customer's name must be text of 1 to 200 characters.");
    person.name = name.trim();
  }
  if (locale !== undefined) {
    if (!LOCALES.includes(locale as Locale))
      return bad(
        `The customer's language must be one of ${LOCALES.join(", ")}. Leave it out for any other.`,
      );
    person.locale = locale as Locale;
  }
  if (email !== undefined) {
    if (!isText(email)) return bad("The customer's email must be text.");
    if (email.length > 320 || !EMAIL.test(email))
      return unusable("The customer's email is not an email address.");
    person.email = email;
  }
  return ok(person);
}

function readAddons(addons: unknown): Result<Addons> {
  if (!isObject(addons))
    return bad("The extras must be an object of names and quantities.");
  for (const [name, quantity] of Object.entries(addons))
    if (!Number.isInteger(quantity) || (quantity as number) < 1)
      return bad(
        `The extra "${name.slice(0, 64)}" needs a whole number above zero. Leave it out when there is none.`,
      );
  return ok(addons as Addons);
}

export function readOrder(text: string): Result<Order> {
  const body = jsonBody(text);
  if (!body.ok) return body;
  const { order_id, product, customer, addons = {}, domain } = body.value;
  if (!isBillingId(order_id)) return bad(`The order_id must be ${ID_FORM}.`);
  if (!isText(product)) return bad("The product is missing.");
  if (!isObject(customer)) return bad("The customer is missing.");
  if (!isBillingId(customer.id))
    return bad(`The customer's number must be ${ID_FORM}.`);
  if (isMissing(customer.name)) return bad("The customer's name is missing.");
  if (isMissing(customer.email)) return bad("The customer's email is missing.");
  const person = readPerson(customer);
  if (!person.ok) return person;
  const extras = readAddons(addons);
  if (!extras.ok) return extras;
  if (domain !== undefined && typeof domain !== "string")
    return bad("The domain must be text.");
  const name = domain?.toLowerCase();
  if (name !== undefined && (name.length > 253 || !DOMAIN.test(name)))
    return unusable(
      "The domain cannot be used. Send a name like app.example.com, without https://.",
    );
  return ok({
    order_id,
    product,
    customer: {
      ...(person.value as Required<Person>),
      id: customer.id,
    },
    addons: extras.value,
    domain: name ?? null,
  });
}

export function readSuspend(text: string): Result<{ payUrl?: string | null }> {
  if (!text.trim()) return ok({});
  const body = jsonBody(text);
  if (!body.ok) return body;
  const { pay_url } = body.value;
  if (pay_url === undefined) return ok({});
  if (pay_url === null) return ok({ payUrl: null });
  if (typeof pay_url !== "string") return bad("The pay_url must be text.");
  return isLink(pay_url)
    ? ok({ payUrl: pay_url })
    : unusable(
        "The pay_url cannot be used. Send a link that starts with https://.",
      );
}

/** Null is what the request leaves as it is. */
export function readPlan(
  text: string,
): Result<{ product: string | null; addons: Addons | null }> {
  const body = jsonBody(text);
  if (!body.ok) return body;
  const { product, addons } = body.value;
  if (product === undefined && addons === undefined)
    return bad("Send the new product, the extras, or both.");
  if (product !== undefined && !isText(product))
    return bad("The product must be text.");
  const extras = addons === undefined ? null : readAddons(addons);
  if (extras && !extras.ok) return extras;
  return ok({ product: product ?? null, addons: extras?.value ?? null });
}

export function readCustomerUpdate(text: string): Result<Person> {
  const body = jsonBody(text);
  if (!body.ok) return body;
  const person = readPerson(body.value);
  if (person.ok && !Object.keys(person.value).length)
    return bad("Send a name, a language or an email to change.");
  return person;
}
