import { before, after, beforeEach } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import * as yaml from "js-yaml";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { getDb, __setTestDb, __resetTestDb } from "../../db/client";
import {
  appPorts,
  apps as appsTable,
} from "../../db/schema/control-plane/apps";
import { ipPortsLeft } from "../../db/schema/control-plane/network";
import { runWithIdentity } from "../../auth/request-context";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import {
  ContractVersion,
  type DeployRequest,
} from "../../agent/gen/index.deplo.agent.v1";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  IP_BIND_CAPABILITY,
  NETWORK_EGRESS_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  seedApp,
  seedServer,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import {
  __resetAgentAddressesForTest,
  __setAgentAddressesForTest,
} from "../servers/addresses";
import { renderCompose } from "../../deploy/build/compose-render";
import { __resetCooldowns } from "../../notify/cooldown";
import { insertDomain } from "../app-graph-load";
import { uniqueAutoDomainName } from "../domains/hostname-claim";
import { fakeAddressBook } from "./address-book-test-helpers";
import { setPoolAddress } from "./pool";
import { assignAddress, releaseAddress } from "./assign";

export const STAFF = "user_staff";
export const SERVER_2 = "srv_2";
export const GONE = "203.0.113.40";
export const LEFT = "203.0.113.41";
export const PROFILE = Symbol.for("deplo.instance-profile");
export const COMPOSE = `services:\n  api:\n    image: nginx\n    ports:\n      - "${GONE}:8080:80"\n      - "9000:9000"\n`;

export let db: TestDb;
export let pg: PGlite;
export let deployed: Record<string, string> = {};
export let rerouted: Record<string, string> = {};
export let unreachable = new Set<string>();
export let neverDeployed = new Set<string>();
export let stopRefused = new Set<string>();
export let upFails = new Set<string>();
/** Stacks whose containers survive a delete. */
export let survives = new Set<string>();
/** What a restore brings back up, by slug. */
export let archived: Record<string, string> = {};
export let agentCapabilities: string[] = [];
export let broughtUp: {
  slug: string;
  services?: string[];
  composeUpArgs: string[];
}[] = [];
export const addressBook = fakeAddressBook();
/** What a deploy sends the agent. */
export let deploys: DeployRequest[] = [];
/** What a test does while the agent brings a stack up, or gives an address back. */
export const during: {
  reroute?: (slug: string) => Promise<void>;
  unbind?: () => Promise<void>;
} = {};
export let calls: string[] = [];

/** Registers the database, the agent stub and the workloads each test starts from. */
export function releaseFixture(): void {
  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    __setAgentConnectorForTest(
      async () =>
        ({
          hello: async () => ({
            contractVersion: ContractVersion.CONTRACT_VERSION_V1,
            dockerAvailable: true,
            agentVersion: "9.9.9",
            capabilities: agentCapabilities,
          }),
          deploy: async function* (req: DeployRequest) {
            deploys.push(req);
            yield { seq: 1, result: { ready: true } };
          },
          bindAddress: addressBook.bindAddress,
          unbindAddress: async (req: { address: string }) => {
            await during.unbind?.();
            return addressBook.unbindAddress(req);
          },
          setNetworkEgress: addressBook.setNetworkEgress,
          readStack: async (slug: string) => {
            if (unreachable.has(slug)) throw new Error("server unreachable");
            if (neverDeployed.has(slug)) return { exists: false, yaml: "" };
            return { exists: true, yaml: deployed[slug] ?? "services: {}\n" };
          },
          stopStack: async (slug: string) => {
            calls.push(`stop ${slug}`);
            return stopRefused.has(slug)
              ? { ok: false, error: "the daemon is busy" }
              : { ok: true, error: "" };
          },
          listInstances: async (_id: string, slug: string) =>
            survives.has(slug) ? [{ name: `deplo-${slug}` }] : [],
          destroyStack: async (slug: string) => {
            calls.push(`destroy ${slug}`);
            if (survives.has(slug)) return { ok: false, error: "disk busy" };
            neverDeployed.add(slug);
            delete deployed[slug];
            return { ok: true, error: "" };
          },
          removeImage: async () => ({ ok: true, error: "" }),
          restore: async function* (req: { project?: { slug: string } }) {
            const slug = req.project!.slug;
            deployed[slug] = archived[slug]!;
            yield { result: { ok: true, error: "" } };
          },
          checkPort: async () => ({ available: true, reason: "" }),
          startStack: async (slug: string) => {
            calls.push(`start ${slug}`);
            return { ok: true, error: "" };
          },
          reroute: async (req: {
            slug: string;
            composeYaml: string;
            services?: string[];
            composeUpArgs: string[];
          }) => {
            calls.push(`reroute ${req.slug}`);
            broughtUp.push({
              slug: req.slug,
              services: req.services,
              composeUpArgs: req.composeUpArgs,
            });
            await during.reroute?.(req.slug);
            // The agent saves the file first, and keeps it when the stack does not come up.
            deployed[req.slug] = req.composeYaml;
            if (upFails.has(req.slug))
              return { ok: false, error: "no such image" };
            rerouted[req.slug] = req.composeYaml;
            return { ok: true, error: "" };
          },
          close() {},
        }) as unknown as AgentConnection,
    );
    __setAgentAddressesForTest(async () => ["203.0.113.10"]);
  });
  after(async () => {
    __setAgentConnectorForTest();
    __resetAgentAddressesForTest();
    __resetTestDb();
    await pg.close();
  });
  beforeEach(async () => {
    delete (globalThis as Record<symbol, unknown>)[PROFILE];
    addressBook.reset();
    unreachable = new Set();
    neverDeployed = new Set();
    stopRefused = new Set();
    upFails = new Set();
    survives = new Set();
    archived = {};
    agentCapabilities = [IP_BIND_CAPABILITY, NETWORK_EGRESS_CAPABILITY];
    broughtUp = [];
    deploys = [];
    delete during.reroute;
    delete during.unbind;
    calls = [];
    __resetCooldowns();
    await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table databases, pending_teardowns, backup_runs, backup_destination, server_ip_addresses, ip_assignments, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
    await seedIdentity(db, {
      users: [
        { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
        { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: true },
      ],
    });
    await pg.exec(
      `update users set two_factor_enabled = true where id = '${STAFF}'`,
    );
    await seedServer(db, SERVER_1, { provisioned: true });
    await seedApp(db, {
      id: "prj_web",
      slug: "web",
      source: "docker-image",
      repo: null,
      status: "active",
    });
    await db.insert(appPorts).values({
      appId: "prj_web",
      position: 0,
      portId: "p1",
      published: 15432,
      target: 5432,
      protocol: "tcp",
    });
    await seedApp(db, {
      id: "prj_stack",
      slug: "stack",
      source: "compose",
      status: "active",
      compose: COMPOSE,
    });
    await seedDatabase(db, {
      id: "db_main",
      name: "main",
      serverId: SERVER_1,
      exposedPublicly: true,
      exposedPort: 25432,
    });
    deployed = {
      web: renderCompose({
        network: `deplo-team-${TEAM_A}`,
        name: "deplo-web",
        image: "deplo/web:abc",
        port: 3000,
        appId: "prj_web",
        deployKey: "web",
        routes: [],
        env: {},
        injectPort: false,
        ports: [`${GONE}:15432:5432`],
      }),
    };
  });
}

export const staff = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: STAFF, teamId: TEAM_B }, fn);
export const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

export async function give(address: string): Promise<string> {
  await staff(() => setPoolAddress(SERVER_1, address, "dedicated"));
  return staff(() =>
    assignAddress({ serverId: SERVER_1, address, teamId: TEAM_A }),
  );
}

export async function release(id: string): Promise<void> {
  rerouted = {};
  await staff(() => releaseAddress(id));
}

export const portsOf = (stack: string | undefined, service: string) =>
  (
    yaml.load(stack ?? "") as {
      services: Record<string, { ports?: unknown[] }>;
    }
  ).services[service]?.ports ?? [];

export async function failedRelease(...slugs: string[]): Promise<string> {
  const gone = await give(GONE);
  await give(LEFT);
  unreachable = new Set(slugs);
  await release(gone);
  unreachable = new Set();
  return gone;
}

export const giveToB = () =>
  staff(() =>
    assignAddress({ serverId: SERVER_1, address: GONE, teamId: TEAM_B }),
  );
export const blockedBy = (name: RegExp) => (e: unknown) =>
  (e as { key?: string }).key === "servers.ipPool.portsLeftOn" &&
  name.test(String((e as { params?: { names?: string } }).params?.names));

export async function markOf(id: string) {
  const left = await db
    .select()
    .from(ipPortsLeft)
    .where(eq(ipPortsLeft.assignmentId, id));
  const of = (kind: string) =>
    left
      .filter((l) => l.kind === kind)
      .map((l) => l.workloadId)
      .sort();
  return left.length ? { apps: of("app"), databases: of("database") } : null;
}

export async function mark(
  id: string,
  left: { apps: string[]; databases: string[] },
): Promise<void> {
  await db.insert(ipPortsLeft).values([
    ...left.apps.map((w) => ({
      assignmentId: id,
      kind: "app" as const,
      workloadId: w,
    })),
    ...left.databases.map((w) => ({
      assignmentId: id,
      kind: "database" as const,
      workloadId: w,
    })),
  ]);
}

export const onlyWeb = { apps: ["prj_web"], databases: [] };

export const setWeb = (patch: Partial<typeof appsTable.$inferInsert>) =>
  db.update(appsTable).set(patch).where(eq(appsTable.id, "prj_web"));

export async function autoDomain(
  appId: string,
  slug: string,
  service?: string,
) {
  await insertDomain(getDb(), {
    id: `dom_${slug}`,
    appId,
    name: await uniqueAutoDomainName(slug, "10.0.0.1"),
    status: "valid",
    primary: true,
    redirectTo: null,
    ssl: false,
    source: "auto",
    port: 80,
    service,
    certProvider: "none",
    createdAt: "2026-12-10T00:00:00.000Z",
  });
}
