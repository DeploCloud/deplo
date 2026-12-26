import { testCallback } from "../callbacks";
import { randomId, randomSecret, sha256 } from "../shared/crypto";
import { attempt, call } from "../shared/host";
import { logStaff } from "../shared/log";
import { all, insert, one, update } from "../shared/store";
import {
  type BillingRequestRow,
  type Fn,
  type IntegrationRow,
  ok,
  type Page,
  PAGE_SIZE,
  refuse,
  type Result,
} from "../shared/types";
import { V4 } from "../shared/url";

/** Neither the key nor the secret leaves the worker again. */
export type IntegrationView = Omit<
  IntegrationRow,
  "key_hash" | "callback_secret"
> & {
  /** Its address for notices may be one of a private network. */
  private: boolean;
};
export interface IntegrationList {
  integrations: IntegrationView[];
  /** What the billing needs besides the key. */
  panelUrl: string;
}
export interface SaveIntegration {
  id?: string;
  name: string;
  type: IntegrationRow["type"];
  allowedIps: string[];
  perMinute: number;
  callbackUrl: string | null;
  allowPrivate: boolean;
  activationBy: IntegrationRow["activation_by"];
}

/** What the platform lets through a public webhook, whatever the integration says. */
const MAX_PER_MINUTE = 1200;

const notFound = () =>
  refuse("integration_not_found", "provider", "There is no such integration.");
const wrong = (field: keyof SaveIntegration, message: string) =>
  refuse("invalid_value", "provider", message, { field });

const view = (
  { key_hash: _hash, callback_secret: _secret, ...shown }: IntegrationRow,
  isPrivate: boolean,
): IntegrationView => ({ ...shown, private: isPrivate });

// A page sends the id: anything but text would be a condition of its own.
const find = async (id: unknown) =>
  typeof id === "string" ? one("integrations", { id }) : null;

/** The integration, only while it is on. */
async function working(id: unknown): Promise<Result<IntegrationRow>> {
  const row = await find(id);
  if (!row) return notFound();
  return row.disabled_at
    ? refuse(
        "integration_disabled",
        "provider",
        `The integration "${row.name}" is turned off.`,
      )
    : ok(row);
}

// The worker has no URL: `origin` is what Deplo approves, `rest` what follows it.
const ADDRESS =
  /^https:\/\/([a-z0-9.-]+|\[[0-9a-f:.]+\])(?::(\d{1,5}))?((?:[/?][^\s#\\]*)?)$/i;
function addressOf(text: string): { origin: string; url: string } | null {
  const [, host, port, rest] = ADDRESS.exec(text) ?? [];
  if (!host || text.length > 2048 || Number(port ?? 443) > 65535) return null;
  const origin = `https://${host.toLowerCase()}${port && Number(port) !== 443 ? `:${port}` : ""}`;
  return {
    origin,
    url: origin + (rest.startsWith("?") ? `/${rest}` : rest || "/"),
  };
}

const originOf = (url: string | null) => url && addressOf(url)?.origin;

/** The address in the one form a request arrives with, or null. */
function ipOf(text: string): string | null {
  if (V4.test(text)) return text;
  const low = text.toLowerCase();
  const mapped = low.replace(/^::ffff:/, "");
  if (V4.test(mapped)) return mapped;
  const sides = low.split("::");
  if (sides.length > 2) return null;
  const [head, tail = []] = sides.map((s) => (s ? s.split(":") : []));
  const missing = 8 - head.length - tail.length;
  if (sides.length === 2 ? missing < 1 : missing !== 0) return null;
  const parts = [...head, ...Array<string>(missing).fill("0"), ...tail];
  if (!parts.every((p) => /^[0-9a-f]{1,4}$/.test(p))) return null;
  const plain = parts.map((p) => p.replace(/^0+(?=.)/, "")).join(":");
  // The longest run of zeros, the first of equals, becomes "::" (RFC 5952).
  const [run] = (plain.match(/\b0(:0)+\b/g) ?? []).sort(
    (a, b) => b.length - a.length,
  );
  return run ? plain.replace(new RegExp(`(^|:)${run}(:|$)`), "::") : plain;
}

/** Deplo keeps approving only what an integration still uses: it also clears what a run that died left. */
async function dropUnusedOrigins(): Promise<void> {
  const using = await all(
    "integrations",
    { disabled_at: null },
    { columns: ["callback_url"] },
  );
  const used = using.map((i) => originOf(i.callback_url));
  const approved = await attempt("destinations.approve", { op: "list" });
  for (const { origin } of approved.value ?? [])
    if (!used.includes(origin))
      await attempt("destinations.approve", { op: "remove", origin });
}

/** Names are told apart only among the integrations that are on. */
async function nameTaken(name: string, id?: string): Promise<boolean> {
  const on = await all(
    "integrations",
    { disabled_at: null },
    { columns: ["id", "name"] },
  );
  return on.some(
    (o) => o.id !== id && o.name.toLowerCase() === name.toLowerCase(),
  );
}

/** How many addresses Deplo approves for one extension. */
const MAX_ORIGINS = 20;

/** Lets notices go to `origin`, as a public address or as a private one. */
async function approve(
  origin: string,
  allowPrivate: boolean,
): Promise<Result<null>> {
  const done = await attempt("destinations.approve", {
    op: "approve",
    origin,
    allowPrivate,
  });
  if (done.code === undefined) return ok(null);
  const { code, message } = done;
  if (code === "FORBIDDEN" && allowPrivate)
    return refuse(
      "admin_only",
      "provider",
      "Only an instance admin may confirm a private address.",
      { field: "allowPrivate" },
    );
  if (code === "BAD_INPUT") {
    // One code for every reason: only Deplo's words tell a name that is not found.
    if (/could not be looked up/.test(message))
      return refuse(
        "callback_unresolved",
        "provider",
        `The name in ${origin} was not found.`,
        { field: "callbackUrl" },
      );
    const { value: now } = await attempt("destinations.approve", {
      op: "list",
    });
    if (now && now.length >= MAX_ORIGINS)
      return refuse(
        "destinations_full",
        "provider",
        `Notices already go to ${MAX_ORIGINS} addresses. Turn off an integration you no longer use.`,
        { field: "callbackUrl" },
      );
  }
  if (code === "BAD_INPUT" || code === "FORBIDDEN")
    return wrong(
      "callbackUrl",
      `${origin} is not a public address that can receive notices.`,
    );
  return refuse(
    "unavailable",
    "deplo",
    "The address for notices could not be approved. Save again.",
  );
}

const list: Fn<Record<string, never>, IntegrationList> = async () => {
  const rows = (await all("integrations", undefined, {
    orderBy: [{ column: "created_at" }],
  })) as IntegrationRow[];
  const { panelUrl } = await call("hosting.settings.write", { op: "read" });
  const approved = await call("destinations.approve", { op: "list" });
  const inside = approved.filter((d) => d.private).map((d) => d.origin);
  return ok({
    integrations: rows.map((i) =>
      view(i, inside.includes(originOf(i.callback_url) ?? "")),
    ),
    panelUrl,
  });
};

const save: Fn<SaveIntegration, IntegrationView> = async (input, who) => {
  const { id, type, perMinute, activationBy } = input;
  const old = id === undefined ? null : await find(id);
  if (id !== undefined && !old) return notFound();
  const name = String(input.name ?? "").trim();
  if (!name || name.length > 100)
    return wrong("name", "The name needs 1 to 100 characters.");
  if (type !== "whmcs" && type !== "custom")
    return wrong("type", "The billing is WHMCS or your own.");
  if (activationBy !== "deplo" && activationBy !== "billing")
    return wrong("activationBy", "Say who sends the activation link.");
  if (
    !Number.isInteger(perMinute) ||
    perMinute < 1 ||
    perMinute > MAX_PER_MINUTE
  )
    return wrong(
      "perMinute",
      `The requests a minute go from 1 to ${MAX_PER_MINUTE}.`,
    );
  if (!Array.isArray(input.allowedIps) || input.allowedIps.length > 100)
    return wrong("allowedIps", "Give at most 100 addresses.");
  const ips = input.allowedIps
    .map((ip) => String(ip).trim())
    .filter(Boolean)
    .map(ipOf);
  if (ips.includes(null))
    return wrong("allowedIps", "Each line is one IP address, with no range.");
  const typed = String(input.callbackUrl ?? "").trim();
  const address = typed ? addressOf(typed) : null;
  if (typed && !address)
    return wrong("callbackUrl", "The address must start with https://.");
  if (type === "whmcs" && !address)
    return wrong(
      "callbackUrl",
      "Without its address WHMCS never learns that an order is ready.",
    );

  if (await nameTaken(name, id))
    return refuse(
      "already_exists",
      "provider",
      `There is already an integration called "${name}".`,
      { field: "name" },
    );

  const allowPrivate = input.allowPrivate === true;
  // One that is off gets nothing: its address is approved when it comes back.
  const off = !!old?.disabled_at;
  if (address && !off) {
    const approved = await approve(address.origin, allowPrivate);
    if (!approved.ok) return approved;
  }
  const set = {
    name,
    type,
    per_minute: perMinute,
    allowed_ips_json: JSON.stringify([...new Set(ips)]),
    callback_url: address?.url ?? null,
    activation_by: activationBy,
  };
  const key = id ?? randomId("int");
  if (id === undefined)
    await insert("integrations", {
      ...set,
      id: key,
      // No key opens it until staff ask for one; notices are never signed with an empty secret.
      key_prefix: "",
      key_hash: "",
      callback_secret: randomSecret(),
    });
  else await update("integrations", { id }, set);
  await dropUnusedOrigins();
  await logStaff(who, "integrations.save", name);
  const saved = (await one("integrations", { id: key }))!;
  return ok(view(saved, !!address && !off && allowPrivate));
};

/** Whether one that is off can come back: turning it off gave up its name and its address. */
async function mayReturn(
  { id, name, callback_url }: IntegrationRow,
  allowPrivate: boolean,
): Promise<Result<null>> {
  if (await nameTaken(name, id))
    return refuse(
      "name_taken",
      "provider",
      `Another integration is called "${name}" now. Change the name of this one.`,
    );
  const origin = originOf(callback_url);
  if (!origin) return ok(null);
  const approved = await approve(origin, allowPrivate);
  return !approved.ok && approved.error.code === "invalid_value"
    ? refuse("callback_refused", "provider", approved.error.message, {
        field: "allowPrivate",
      })
    : approved;
}

/** The only time the key is said. The one before it stops here; one that is off comes back on. */
const newKey: Fn<
  { id: string; allowPrivate?: boolean },
  { key: string }
> = async ({ id, allowPrivate }, who) => {
  const row = await find(id);
  if (!row) return notFound();
  if (row.disabled_at) {
    const may = await mayReturn(row, allowPrivate === true);
    if (!may.ok) return may;
  }
  const prefix = randomId("dhk").slice(0, 12);
  const key = `${prefix}_${randomSecret()}`;
  await update(
    "integrations",
    { id },
    // Nobody has called with this one: "The billing has called" starts again.
    {
      key_prefix: prefix,
      key_hash: await sha256(key),
      last_seen_at: null,
      disabled_at: null,
    },
  );
  await logStaff(who, "integrations.new_key", row.name, prefix);
  return ok({ key });
};

/** The only time the secret is said. */
const newSecret: Fn<{ id: string }, { secret: string }> = async (
  { id },
  who,
) => {
  const found = await working(id);
  if (!found.ok) return found;
  const secret = randomSecret();
  await update("integrations", { id }, { callback_secret: secret });
  await logStaff(who, "integrations.new_secret", found.value.name);
  return ok({ secret });
};

const disable: Fn<{ id: string }, null> = async ({ id }, who) => {
  const row = await find(id);
  if (!row) return notFound();
  if (row.disabled_at) return ok(null);
  await update(
    "integrations",
    { id },
    { disabled_at: new Date().toISOString() },
  );
  await dropUnusedOrigins();
  await logStaff(who, "integrations.disable", row.name);
  return ok(null);
};

/** `answer` is what the billing said when it did not take the notice, null when it did. */
const test: Fn<{ id: string }, { answer: string | null }> = async (
  { id },
  who,
) => {
  const found = await working(id);
  if (!found.ok) return found;
  if (!found.value.callback_url)
    return refuse(
      "callback_missing",
      "provider",
      "The integration has no address for notices.",
    );
  const sent = await testCallback(found.value);
  await logStaff(who, "integrations.test", found.value.name);
  if (sent.ok) return ok({ answer: null });
  return sent.error.code === "callback_failed"
    ? ok({ answer: sent.error.message })
    : sent;
};

const requests: Fn<
  { id: string; page: number },
  Page<BillingRequestRow>
> = async ({ id, page }) => {
  const rows = (await all(
    "billing_requests",
    { integration_id: id },
    {
      orderBy: [
        { column: "at", direction: "desc" },
        { column: "id", direction: "desc" },
      ],
      limit: PAGE_SIZE + 1,
      offset: page * PAGE_SIZE,
    },
  )) as BillingRequestRow[];
  return ok({
    rows: rows.slice(0, PAGE_SIZE),
    page,
    more: rows.length > PAGE_SIZE,
  });
};

export const functions = {
  "integrations.list": list,
  "integrations.save": save,
  "integrations.new_key": newKey,
  "integrations.new_secret": newSecret,
  "integrations.disable": disable,
  "integrations.test": test,
  "integrations.requests": requests,
};
