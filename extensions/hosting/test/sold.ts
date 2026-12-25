import { insert, type New, type Table } from "../src/shared/store";
import type {
  Refusal,
  Result,
  ServiceRow,
  StaffActionRow,
} from "../src/shared/types";
import type { FakeApp, FakeTeam } from "./deplo";
import { aCustomer, aService, type HostingHost } from "./host";

const RUNNING = {
  suspendedAt: null,
  suspendedReason: null,
  suspendedPayUrl: null,
  closesAt: null,
  pendingStops: [],
};

export function aTeam(host: HostingHost, id: string, name: string): FakeTeam {
  const team: FakeTeam = {
    id,
    name,
    slug: id,
    ownerUserId: "usr_1",
    preset: "one_app",
    deleteWhenEmpty: true,
    quota: null,
    ...RUNNING,
  };
  host.deplo.teams.set(id, team);
  return team;
}

export function anApp(
  host: HostingHost,
  id: string,
  teamId: string,
  serverId = "srv_1",
): FakeApp {
  const app: FakeApp = {
    id,
    teamId,
    serverId,
    name: id,
    slug: id,
    url: `https://${id}.apps.example.com`,
    status: "running",
    templateSlug: "n8n",
    inputs: {},
    resources: {},
    domains: [],
    deployment: null,
    ...RUNNING,
  };
  host.deplo.apps.set(id, app);
  return app;
}

type Rows = { [T in Table]?: New<T>[] };
export const seed = (host: HostingHost, rows: Rows) =>
  host.inside(async () => {
    for (const [table, list] of Object.entries(rows))
      for (const row of list) await insert(table as Table, row as never);
  });

/** Mario with an App on srv_1, and Anna with a package, as an order leaves them. */
export async function twoCustomers(host: HostingHost) {
  aTeam(host, "team_1", "Mario Rossi apps");
  anApp(host, "app_1", "team_1");
  aTeam(host, "team_2", "Anna Verdi");
  await seed(host, {
    integrations: [
      {
        id: "int_1",
        name: "WHMCS",
        type: "whmcs",
        key_prefix: "dhk_1",
        key_hash: "hash",
        callback_secret: "secret",
      },
    ],
    customers: [
      aCustomer(),
      aCustomer({
        id: "cus_2",
        billing_id: "56",
        name: "Anna Verdi",
        email: "anna@example.com",
        team_id: null,
        team_name: null,
      }),
    ],
    services: [
      aService(),
      aService({
        id: "svc_2",
        order_id: "1043",
        customer_id: "cus_2",
        mode: "managed",
        product_name: "Package",
        team_id: "team_2",
        team_name: "Anna Verdi",
        app_id: null,
        app_name: null,
        ip_kind: "dedicated",
        ip_count: 1,
      }),
    ],
  });
}

/** What Deplo itself has of a service in this state. */
export function inDeplo(host: HostingHost, s: ServiceRow, ownerUserId: string) {
  if (!s.team_id || s.state === "deleted" || s.state === "failed") return;
  const { teams } = host.deplo;
  const team =
    teams.get(s.team_id) ?? aTeam(host, s.team_id, s.team_name ?? "");
  team.ownerUserId = ownerUserId;
  if (s.mode === "managed")
    Object.assign(team, { preset: "managed", deleteWhenEmpty: false });
  const sold =
    s.mode === "app" ? anApp(host, s.app_id!, team.id, s.server_id!) : team;
  if (s.state === "suspended" || s.state === "closing")
    sold.suspendedAt = new Date().toISOString();
  if (s.state === "closing")
    sold.closesAt = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();
}

export const value = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`refused: ${JSON.stringify(r.error)}`);
  return r.value;
};
export const refused = (r: Result<unknown>): [Refusal["code"], string?] => {
  if (r.ok) throw new Error("it was not refused");
  return r.error.field ? [r.error.code, r.error.field] : [r.error.code];
};

export const staffActions = (host: HostingHost) =>
  host.inside(async () => {
    const { all } = await import("../src/shared/store");
    return (await all("staff_actions")) as StaffActionRow[];
  });
