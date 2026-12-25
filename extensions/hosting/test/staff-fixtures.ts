import assert from "node:assert/strict";
import { all, insert } from "../src/shared/store";
import type {
  CustomerRow,
  IntegrationRow,
  Result,
  ServiceRow,
} from "../src/shared/types";
import { aCustomer, aService, type HostingHost } from "./host";

export const good = <T>(r: Result<T>): T => {
  assert.ok(r.ok, r.ok ? "" : r.error.code);
  return r.value;
};
export const codeOf = (r: Result<unknown>) => (r.ok ? "ok" : r.error.code);
export const actions = (host: HostingHost) =>
  host.inside(() => all("staff_actions"));

const nth = (i: number) =>
  new Date(Date.UTC(2026, 11, 1) + i * 60_000).toISOString();

/** Rows in the order given, each a minute newer; `SECRET` marks what nobody may read. */
export async function seed(
  host: HostingHost,
  rows: {
    customers?: Partial<CustomerRow>[];
    services?: Partial<ServiceRow>[];
  },
) {
  const customers = (rows.customers ?? [{}]).map((c, i) =>
    aCustomer({
      id: `cus_${i + 1}`,
      billing_id: `${55 + i}`,
      created_at: nth(i),
      ...c,
    }),
  );
  const services = (rows.services ?? []).map((s, i) =>
    aService({
      id: `svc_${i + 1}`,
      order_id: `${1042 + i}`,
      app_id: `app_${i + 1}`,
      created_at: nth(i),
      ...s,
    }),
  );
  await host.inside(async () => {
    for (const [id, name] of [
      ["int_1", "WHMCS"],
      ["int_2", "Shop"],
    ])
      await insert("integrations", {
        id,
        name,
        type: "whmcs",
        key_prefix: "dhk_1",
        key_hash: "SECRET-hash",
        callback_secret: "SECRET-callback",
      } satisfies Partial<IntegrationRow>);
  });
  // A run of its own for each row: the calls of a run are counted.
  for (const c of customers) await host.inside(() => insert("customers", c));
  for (const s of services) await host.inside(() => insert("services", s));
  for (const s of services) inDeplo(host, s);
}

/** The team and the App of a service, as the engine would have left them. */
function inDeplo({ deplo }: HostingHost, s: ServiceRow) {
  if (!s.team_id || s.state === "deleted" || s.state === "failed") return;
  const off = s.state === "suspended" || s.state === "closing";
  const lifecycle = {
    suspendedAt: off ? nth(0) : null,
    suspendedReason: null,
    suspendedPayUrl: null,
    closesAt: s.state === "closing" ? nth(99_999) : null,
    pendingStops: [],
  };
  const managed = s.mode === "managed";
  if (!deplo.teams.has(s.team_id))
    deplo.teams.set(s.team_id, {
      id: s.team_id,
      name: s.team_id,
      slug: s.team_id,
      ownerUserId: deplo.addUser({ email: `${s.team_id}@example.com` }).userId,
      preset: managed ? "managed" : "one_app",
      deleteWhenEmpty: !managed,
      quota: null,
      ...lifecycle,
      ...(managed ? {} : { suspendedAt: null, closesAt: null }),
    });
  if (managed || !s.app_id) return;
  deplo.apps.set(s.app_id, {
    id: s.app_id,
    teamId: s.team_id,
    serverId: s.server_id!,
    name: "n8n",
    slug: s.app_id,
    url: "https://n8n.apps.example.com",
    status: off ? "stopped" : "running",
    templateSlug: "n8n",
    inputs: {},
    resources: {},
    domains: [],
    deployment: null,
    ...lifecycle,
  });
}
