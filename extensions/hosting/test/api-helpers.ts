import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Answers } from "@deplocloud/sdk/test";
import { all, insert, type New, type Table } from "../src/shared/store";
import { openapi, problems } from "./contract";
import { billing, type HostingHost, hosting } from "./host";

export const KEY_A = `dhk_0000000a_${"a".repeat(43)}`;
export const KEY_B = `dhk_0000000b_${"b".repeat(43)}`;

export const anIntegration = (
  id: string,
  key: string,
  change: Partial<New<"integrations">> = {},
): New<"integrations"> => ({
  id,
  name: `Billing ${id}`,
  type: "whmcs",
  key_prefix: key.slice(0, 12),
  key_hash: createHash("sha256").update(key).digest("hex"),
  callback_secret: "callback-secret",
  ...change,
});

/** Two billings, int_1 and int_2, with the keys A and B. */
export async function connected(
  answers?: Answers,
  change?: Partial<New<"integrations">>,
): Promise<HostingHost> {
  const host = hosting(answers);
  await put(host, "integrations", anIntegration("int_1", KEY_A, change));
  await put(host, "integrations", anIntegration("int_2", KEY_B));
  return host;
}

export const put = <T extends Table>(
  host: HostingHost,
  table: T,
  ...rows: New<T>[]
) =>
  host.inside(async () => {
    for (const row of rows) assert.ok(await insert(table, row));
  });

export const rows = <T extends Table>(host: HostingHost, table: T) =>
  host.inside(() => all(table));

export const ORDER = {
  order_id: "1042",
  product: "n8n-small",
  customer: {
    id: "55",
    name: "Mario Rossi",
    email: "mario@example.com",
    locale: "it",
  },
};

type Method = "GET" | "POST" | "PATCH";
const params: Record<string, string> = {
  "{order_id}": "[^/]+",
  "{customer_id}": "[^/]+",
};
const operations = Object.entries(
  openapi.paths as Record<string, Record<string, { responses: object }>>,
).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([method]) => method !== "parameters")
    .map(([method, { responses }]) => ({
      method: method.toUpperCase(),
      path,
      responses: responses as Record<string, Response>,
      is: new RegExp(
        `^${path.replace(/\{\w+\}/g, (name) => params[name])}(\\?.*)?$`,
      ),
    })),
);
export const OPERATIONS = operations.map((o) => `${o.method} ${o.path}`);

interface Response {
  $ref?: string;
  content?: { "application/json": { schema: { $ref: string } } };
}

/** The answer of a billing request, once it is checked against openapi.yaml: status, schema and headers. */
export async function ask(
  host: HostingHost,
  method: Method,
  path: string,
  body?: unknown,
  key: string | undefined = KEY_A,
  ip?: string,
) {
  const got = await billing(host, method, path, body, key, ip);
  const operation = operations.find(
    (o) => o.method === method && o.is.test(path),
  );
  const said = `${method} ${path} → ${got.status} ${JSON.stringify(got.json)}`;
  assert.equal(got.headers["content-type"], "application/json", said);
  if (!operation) {
    assert.deepEqual(problems("Error", got.json), [], said);
    return got;
  }
  let response = operation.responses[got.status];
  assert.ok(response, `${said}: the contract does not have this status`);
  if (response.$ref)
    response = openapi.components.responses[response.$ref.split("/").at(-1)!];
  const { schema } = response.content!["application/json"];
  assert.deepEqual(
    problems(schema.$ref.split("/").at(-1)!, got.json),
    [],
    said,
  );
  if (got.status >= 400)
    assert.ok(CODES[got.status].includes(got.json.error.code), said);
  if (got.status === 429) assert.ok(Number(got.headers["retry-after"]) >= 1);
  return got;
}

/** The codes openapi.yaml names under each status. */
const CODES: Record<number, string[]> = {
  400: ["invalid_request"],
  401: ["invalid_key"],
  403: ["ip_not_allowed", "staff_account"],
  404: ["service_not_found", "customer_not_found", "not_found"],
  409: [
    "order_conflict",
    "email_in_use",
    "different_service_type",
    "plan_too_small",
    "service_not_ready",
    "service_failed",
    "service_closed",
    "service_not_closing",
    "service_moving",
    "customer_activated",
    "customer_no_access",
    "customer_shared",
    "suspended_by_staff",
    "app_in_another_team",
  ],
  413: ["invalid_request"],
  422: ["product_not_found", "addon_not_available", "invalid_value"],
  429: ["rate_limited"],
  503: ["no_capacity", "server_unreachable", "unavailable"],
};

/** `status code`, the short form the tables of the tests use. */
export const short = (got: {
  status: number;
  json: { error?: { code: string } };
}) =>
  got.json?.error ? `${got.status} ${got.json.error.code}` : `${got.status}`;
