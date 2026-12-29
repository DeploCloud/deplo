import { after, before, beforeEach } from "node:test";

import type { PGlite } from "@electric-sql/pglite";

import type {
  AccessRow,
  ConnectionRow,
  ReadServerLogRequest,
} from "../../agent/gen/server_logs";
import { runWithIdentity } from "../../auth/request-context";
import { __resetTestDb, __setTestDb } from "../../db/client";
import {
  ipAssignments,
  serverIpAddresses,
} from "../../db/schema/control-plane/network";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  ACCESS_LOG_CAPABILITY,
  EGRESS_LOG_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import {
  seedApp,
  seedServer,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  __resetAgentAddressesForTest,
  __setAgentAddressesForTest,
} from "../servers/addresses";
import { searchNetworkLogs, type NetworkLogSearch } from "./search";

export const STAFF = "user_staff";
export const MEMBER_B = "user_member_b";
export const IP = "203.0.113.20";
export const AT = "2026-12-20T10:00:00.000Z";
export const T = Date.parse(AT);
export const MINUTE = 60_000;
const PROFILE = Symbol.for("deplo.instance-profile");
const BOTH = [EGRESS_LOG_CAPABILITY, ACCESS_LOG_CAPABILITY];

export interface Page<R> {
  rows?: R[];
  nextCursor?: string;
  gap?: boolean;
  lost?: number;
  trimmed?: boolean;
  windowEnd?: boolean;
}
type Read<R> = (
  req: ReadServerLogRequest,
  server: string,
) => Page<R> | Promise<Page<R>>;

/** The database and the stubbed server agents of one test. */
export const bench = {} as {
  db: TestDb;
  pg: PGlite;
  asked: { server: string; rpc: string; req: ReadServerLogRequest }[];
  connected: string[];
  caps: Record<string, string[]>;
  addresses: Record<string, string[]>;
  /** What each server agent says it has on it now; null when it does not say. */
  has: (server: string) => string[] | null | Promise<string[] | null>;
  down: Record<string, Error>;
  connections: Read<ConnectionRow>;
  access: Read<AccessRow>;
};

export const setProfile = (profile: "standard" | "hosting") => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = profile;
};

export function setUpBench(): void {
  before(async () => {
    Object.assign(bench, await makeTestDb());
    __setTestDb(bench.db);
    __setAgentAddressesForTest(async (server) => bench.has(server));
    __setAgentConnectorForTest(async (server) => {
      bench.connected.push(server);
      if (bench.down[server]) throw bench.down[server];
      const answer =
        (rpc: string, read: () => Read<unknown>) =>
        async (req: ReadServerLogRequest) => {
          bench.asked.push({ server, rpc, req });
          const page = await read()(req, server);
          return {
            nextCursor: "",
            gap: false,
            lost: 0,
            trimmed: false,
            windowEnd: true,
            ...page,
            rows: ((page.rows ?? []) as { unixMs: number }[]).filter(
              (r) => r.unixMs >= req.sinceUnixMs && r.unixMs <= req.untilUnixMs,
            ),
          };
        };
      return {
        hello: async () => ({
          capabilities: bench.caps[server] ?? BOTH,
          publicAddresses: bench.addresses[server] ?? [],
        }),
        readConnectionLog: answer("connections", () => bench.connections),
        readAccessLog: answer("access", () => bench.access),
        close() {},
      } as unknown as AgentConnection;
    });
  });
  after(async () => {
    __setAgentConnectorForTest();
    __resetAgentAddressesForTest();
    __resetTestDb();
    await bench.pg.close();
  });
  beforeEach(async () => {
    await bench.pg.exec(`${TRUNCATE_PROJECT_GRAPH}
      truncate table workload_transfers, server_ip_addresses, ip_assignments, domains, databases,
        environments, projects, instance_settings, activities
        restart identity cascade;
      ${TRUNCATE_IDENTITY}`);
    setProfile("hosting");
    await seedIdentity(bench.db, {
      users: [
        { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
        { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
        { id: MEMBER_B, teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
      ],
    });
    await bench.pg.exec(
      `update users set two_factor_enabled = true where id = '${STAFF}'`,
    );
    await seedServer(bench.db, SERVER_1, { provisioned: true });
    await seedServer(bench.db, "srv_2", { provisioned: true });
    await seedApp(bench.db, { id: "prj_web", slug: "web" });
    Object.assign(bench, {
      asked: [],
      connected: [],
      caps: {},
      addresses: {},
      has: () => [],
      down: {},
      connections: () => ({}),
      access: () => ({}),
    });
  });
}

export const search = (over: Partial<NetworkLogSearch> = {}, userId = STAFF) =>
  runWithIdentity({ userId, teamId: userId === STAFF ? TEAM_B : TEAM_A }, () =>
    searchNetworkLogs({ ip: IP, at: AT, windowMinutes: 15, ...over }),
  );
export const pooled = (
  serverId = SERVER_1,
  kind: "shared" | "dedicated" = "shared",
  address = IP,
  createdAt = "2026-01-01T00:00:00.000Z",
) =>
  bench.db
    .insert(serverIpAddresses)
    .values({ serverId, address, kind, createdAt });
export const assigned = (
  over: Partial<typeof ipAssignments.$inferInsert> = {},
) =>
  bench.db.insert(ipAssignments).values({
    id: `ipa_${Math.random()}`,
    serverId: SERVER_1,
    address: IP,
    teamId: TEAM_A,
    teamName: "Team A",
    assignedBy: "staff",
    assignedAt: "2026-12-01T00:00:00.000Z",
    ...over,
  });
export const conn = (over: Partial<ConnectionRow> = {}): ConnectionRow => ({
  unixMs: T,
  protocol: "tcp",
  sourceIp: "172.18.0.2",
  sourcePort: 40000,
  destinationIp: "198.51.100.9",
  destinationPort: 25,
  egressIp: IP,
  network: "",
  container: "web-1",
  appId: "prj_web",
  slug: "web",
  teamId: "",
  ...over,
});
export const visit = (over: Partial<AccessRow> = {}): AccessRow => ({
  unixMs: T,
  host: "shop.acme.com",
  method: "GET",
  path: "/",
  status: 200,
  clientIp: "198.51.100.7",
  bytes: 10,
  durationMs: 3,
  router: "deplo-web@docker",
  service: "deplo-web@docker",
  ...over,
});
