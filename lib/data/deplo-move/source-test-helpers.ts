import type { PGlite } from "@electric-sql/pglite";

import type { TestDb } from "../../db/test-harness";
import { appVolumes } from "../../db/schema/control-plane/apps";
import { databases } from "../../db/schema/control-plane/databases";
import { deploMovePauses } from "../../db/schema/control-plane/deplo-move";
import { runWithIdentity } from "../../auth/request-context";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { AgentUnreachableError } from "../../infra/agent-client/errors";
import type { WorkloadRef } from "../../deplo-move/protocol";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { seedServerRow } from "../infra-test-helpers";
import {
  seedApp,
  seedDeployment,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { invalidateFrozen } from "./freeze";
import { createMoveCode } from "./source";
import { __setPauseTimingForTest } from "./source-pauses";
import { __setDumperForTest, moveDump, moveHello } from "./source-api";
import type { MoveCaller } from "./source-auth";

let db: TestDb;
let pg: PGlite;

export const PEER = "peer-instance-1";
export const NEW = "https://new.example";
export const SRV = "srv_move";
export const MEMBER = "user_member";
export const PAST = "2000-01-01T00:00:00.000Z";
export const T0 = "2026-01-01T00:00:00.000Z";

export const WEB: WorkloadRef = { kind: "app", id: "prj_web" };
export const MAIN: WorkloadRef = { kind: "database", id: "dbs_main" };
export const MAIN_VOLUME = "deplo-db-main_db-main-data";

// Each source test file's beforeEach: two teams, an enrolled server, a fake agent and dumper.
export async function resetSourceFixture(
  testDb: TestDb,
  testPg: PGlite,
  dataDir: string,
): Promise<void> {
  db = testDb;
  pg = testPg;
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table deplo_moves, deplo_move_pauses, databases, activities,
      users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: MEMBER, teamId: TEAM_B, role: "member", isInstanceAdmin: false },
    ],
  });
  await seedServerRow(db, {
    id: SRV,
    name: "web-1",
    ip: "192.0.2.10",
    host: "192.0.2.10",
    agent: {
      certFingerprint: "fp-old",
      certPem: "-----BEGIN CERTIFICATE-----",
      version: "1.0.0",
    },
  });
  await seedServerRow(db, { id: "srv_never", name: "never-enrolled" });
  __setDumperForTest(async function* () {
    yield '{"kind":"begin"}';
    yield '{"kind":"end"}';
  });
  __setPauseTimingForTest();
  invalidateFrozen();
  process.env.DEPLO_DATA_DIR = dataDir;
  fakeAgent();
}

export function undoSourceFixture(): void {
  __setAgentConnectorForTest();
  __setDumperForTest();
  __setPauseTimingForTest();
  invalidateFrozen();
}

interface Fake {
  calls: string[];
  running: Map<string, boolean>;
  stacks: Map<string, string>;
  present: Set<string>;
  capabilities: string[];
  failStart: boolean;
  exportError: Error | null;
  emptyExport: boolean;
  chunkDelayMs: number;
  // Runs inside the agent call, before it returns: what else happened while it worked.
  onStop: (() => Promise<void>) | null;
  onStart: (() => Promise<void>) | null;
}

export let agent: Fake;

export function fakeAgent(over: Partial<Fake> = {}): Fake {
  const f: Fake = {
    calls: [],
    running: new Map(),
    stacks: new Map(),
    present: new Set(["deplo-web-data", MAIN_VOLUME]),
    capabilities: ["volume-usage"],
    failStart: false,
    exportError: null,
    emptyExport: false,
    chunkDelayMs: 0,
    onStop: null,
    onStart: null,
    ...over,
  };
  agent = f;
  const exported = (label: string) =>
    (async function* () {
      f.calls.push(label);
      if (f.exportError) throw f.exportError;
      if (f.emptyExport) return;
      yield Buffer.from(`${label}|`);
      if (f.chunkDelayMs)
        await new Promise((r) => setTimeout(r, f.chunkDelayMs));
      yield Buffer.from("end");
    })();
  const conn = {
    hello: async () => ({
      capabilities: f.capabilities,
      agentVersion: "1.2.3",
    }),
    listInstances: async (_id: string, slug: string) => [
      { name: slug, running: f.running.get(slug) ?? false },
    ],
    readStack: async (slug: string) =>
      f.stacks.has(slug)
        ? { exists: true, yaml: f.stacks.get(slug)! }
        : { exists: false, yaml: "" },
    volumeUsage: async (names: string[]) =>
      new Map(names.filter((n) => f.present.has(n)).map((n) => [n, 1])),
    stopStack: async (slug: string) => {
      f.calls.push(`stop:${slug}`);
      const hook = f.onStop;
      f.onStop = null;
      await hook?.();
      f.running.set(slug, false);
      return { ok: true, error: "" };
    },
    startStack: async (slug: string) => {
      f.calls.push(`start:${slug}`);
      const hook = f.onStart;
      f.onStart = null;
      await hook?.();
      if (f.failStart) return { ok: false, error: "the daemon is busy" };
      f.running.set(slug, true);
      return { ok: true, error: "" };
    },
    exportVolume: (name: string) => exported(`volume:${name}`),
    exportHostPath: (path: string, allowFile = false) =>
      exported(`hostpath:${path}:${allowFile}`),
    exportFiles: (slug: string) => exported(`files:${slug}`),
    exportImage: (ref: string, removeAfter: boolean) =>
      exported(`image:${ref}:${removeAfter}`),
    close: () => {},
  };
  __setAgentConnectorForTest(async () => conn as unknown as AgentConnection);
  return f;
}

export function unreachable(): void {
  __setAgentConnectorForTest(async () => {
    throw new AgentUnreachableError("connect ECONNREFUSED");
  });
}

export const asAdmin = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

export async function mint(): Promise<MoveCaller> {
  const { code } = await asAdmin(() => createMoveCode());
  return { code, peerInstance: PEER, peerUrl: `${NEW}/` };
}

export async function drain<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

export async function copying(): Promise<MoveCaller> {
  const caller = await mint();
  await moveHello(caller);
  await drain(await moveDump(caller));
  return caller;
}

export async function text(open: Promise<{ chunks: AsyncIterable<Buffer> }>) {
  return Buffer.concat(await drain((await open).chunks)).toString();
}

export async function pauses() {
  return db.select().from(deploMovePauses);
}

export async function seedWeb(): Promise<void> {
  await seedApp(db, { id: WEB.id, slug: "web", serverId: SRV });
  await db.insert(appVolumes).values([
    {
      appId: WEB.id,
      position: 0,
      volumeId: "vol_data",
      type: "named",
      name: "data",
      mountPath: "/var/lib/data",
      readOnly: false,
    },
    {
      appId: WEB.id,
      position: 1,
      volumeId: "vol_cache",
      type: "named",
      name: "cache",
      mountPath: "/cache",
      readOnly: false,
    },
    {
      appId: WEB.id,
      position: 2,
      volumeId: "vol_uploads",
      type: "host",
      name: "uploads",
      hostPath: "/srv/web-uploads/",
      mountPath: "/uploads",
      readOnly: false,
    },
    {
      appId: WEB.id,
      position: 3,
      volumeId: "vol_sock",
      type: "host",
      name: "docker",
      hostPath: "/var/run/docker.sock",
      mountPath: "/var/run/docker.sock",
      readOnly: false,
    },
  ]);
  await seedDeployment(db, {
    id: "dep_build",
    appId: WEB.id,
    serverId: SRV,
    imageRef: "deplo/web:1",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await seedDeployment(db, {
    id: "dep_rollback",
    appId: WEB.id,
    serverId: SRV,
    imageRef: "deplo/web:1",
    rollbackOf: "dep_build",
    createdAt: "2026-01-02T00:00:00.000Z",
  });
  await seedDeployment(db, {
    id: "dep_error",
    appId: WEB.id,
    serverId: SRV,
    status: "error",
    imageRef: "deplo/web:2",
    createdAt: "2026-01-03T00:00:00.000Z",
  });
}

export async function seedMain(): Promise<void> {
  await db.insert(databases).values({
    id: MAIN.id,
    teamId: TEAM_A,
    name: "main",
    type: "postgres",
    version: "16",
    username: "app",
    dbName: "app",
    status: "active",
    serverId: SRV,
    host: "db-main",
    port: 5432,
    connectionStringEnc: "x",
    exposedPublicly: false,
    sizeMb: 0,
    createdAt: T0,
  });
}
