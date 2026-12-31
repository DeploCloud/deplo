import { before, after, beforeEach } from "node:test";
import { gzipSync } from "node:zlib";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { pendingTeardowns } from "../../db/schema/control-plane/deployments";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { runWithIdentity } from "../../auth/request-context";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
  USER_1,
} from "../identity-test-helpers";
import {
  seedApp,
  seedDeployment,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
  SERVER_1,
} from "../app-graph-test-helpers";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { AgentUnreachableError } from "../../infra/agent-client/errors";
import { ContractVersion } from "../../agent/gen/index.deplo.agent.v1";
import {
  __setRunnerForTest,
  __resetQueueForTest,
} from "../../deploy/deploy-queue";

export let db: TestDb;
export let pg: PGlite;

export const SRV_A = SERVER_1;
export const SRV_B = "srv_b";
export const SRV_C = "srv_c";
export const APP = "prj_mv";
export const SLUG = "mv";
export const VOL = "deplo-mv-data";
export const T0 = "2026-01-01T00:00:00.000Z";

export function tarWith(name: string, content: string): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, "latin1");
  header.write("0000644\0", 100, "latin1");
  header.write("0000000\0", 108, "latin1");
  header.write("0000000\0", 116, "latin1");
  header.write(
    content.length.toString(8).padStart(11, "0") + "\0",
    124,
    "latin1",
  );
  header.write("00000000000\0", 136, "latin1");
  header[156] = 0x30;
  header.write("ustar\0", 257, "latin1");
  header.write("00", 263, "latin1");
  header.write("        ", 148, "latin1");
  let sum = 0;
  for (const b of header) sum += b;
  header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "latin1");
  const body = Buffer.alloc(Math.ceil(content.length / 512) * 512);
  body.write(content, 0, "latin1");
  return gzipSync(Buffer.concat([header, body, Buffer.alloc(1024)]));
}
const emptyTar = () => gzipSync(Buffer.alloc(1024));
export const REAL = tarWith("data/real.db", "REAL");

export interface Host {
  stackYaml: string | null;
  volumes: Map<string, Buffer>;
  files: Buffer | null;
  checkout: Buffer | null;
  running: boolean;
  calls: string[];
  onImport?: () => Promise<void>;
  onStart?: () => Promise<void>;
  /** Takes whole deploys, and says whether what it deploys stays up. */
  boots?: () => boolean | Promise<boolean>;
  fail: Partial<
    Record<
      "stop" | "start" | "destroy" | "read" | "import" | "checkout" | "dial",
      string
    >
  >;
}

export function host(init: Partial<Host> = {}): Host {
  return {
    stackYaml: null,
    volumes: new Map(),
    files: null,
    checkout: null,
    running: false,
    calls: [],
    fail: {},
    ...init,
  };
}

export function fleet(hosts: Record<string, Host>) {
  __setAgentConnectorForTest(async (serverId: string) => {
    const h = hosts[serverId];
    if (!h) throw new AgentUnreachableError(`no host ${serverId}`, 14);
    if (h.fail.dial) throw new AgentUnreachableError(h.fail.dial, 14);
    const conn = {
      hello: async () => ({
        contractVersion: ContractVersion.CONTRACT_VERSION_V1,
        dockerAvailable: true,
        agentVersion: "9.9.9",
        capabilities: [
          "volume-usage",
          "files.source",
          "deploy.compose.checkout",
          ...(h.boots
            ? [
                "deploy.network",
                "deploy.compose.multi",
                "deploy.ready-check",
                "deploy.railpack",
              ]
            : []),
        ],
      }),
      deploy: async function* (req: {
        git?: { commit: string };
        composeYaml?: string;
      }) {
        if (h.boots) {
          h.calls.push(`deploy:${SLUG}`);
          h.stackYaml = req.composeYaml ?? "";
          h.running = await h.boots();
          yield {
            seq: 1,
            result: {
              ready: h.running,
              error: h.running ? "" : "Service web keeps restarting",
              commitSha: "",
            },
          };
          return;
        }
        h.calls.push(`checkout:${req.git?.commit}`);
        yield { result: { ready: !h.fail.checkout } };
      },
      readStack: async (slug: string) => {
        h.calls.push(`read:${slug}`);
        if (h.fail.read) throw new Error(h.fail.read);
        return { exists: h.stackYaml != null, yaml: h.stackYaml ?? "" };
      },
      stopStack: async (slug: string) => {
        h.calls.push(`stop:${slug}`);
        if (h.fail.stop) return { ok: false, error: h.fail.stop };
        if (h.stackYaml == null) return { ok: false, error: "no such stack" };
        h.running = false;
        return { ok: true, error: "" };
      },
      startStack: async (slug: string) => {
        h.calls.push(`start:${slug}`);
        await h.onStart?.();
        if (h.fail.start) return { ok: false, error: h.fail.start };
        if (h.stackYaml == null) return { ok: false, error: "no such stack" };
        h.running = true;
        return { ok: true, error: "" };
      },
      destroyStack: async (
        slug: string,
        removeVolumes?: boolean,
        reclaim?: string[],
      ) => {
        h.calls.push(`destroy:${slug}:${removeVolumes ? "v" : "keep"}`);
        if (h.fail.destroy) return { ok: false, error: h.fail.destroy };
        h.stackYaml = null;
        h.files = null;
        h.checkout = null;
        h.running = false;
        if (removeVolumes) h.volumes.clear();
        for (const n of reclaim ?? []) h.volumes.delete(n);
        return { ok: true, error: "" };
      },
      volumeUsage: async (names: string[]) =>
        new Map(
          names
            .filter((n) => h.volumes.has(n))
            .map((n) => [n, h.volumes.get(n)!.length] as const),
        ),
      exportVolume: async function* (name: string) {
        h.calls.push(`export:${name}`);
        const v = h.volumes.get(name);
        if (!v) {
          const e = new Error(`5 NOT_FOUND: no such volume ${name}`);
          (e as { code?: number }).code = 5;
          throw e;
        }
        yield v;
      },
      importVolume: async (
        name: string,
        _wipe: boolean,
        chunks: AsyncIterable<Buffer>,
      ) => {
        h.calls.push(`import:${name}`);
        await h.onImport?.();
        const parts: Buffer[] = [];
        for await (const c of chunks) parts.push(Buffer.from(c));
        if (h.fail.import)
          return {
            ok: false,
            error: h.fail.import,
            bytesWritten: 0,
            sha256: "",
            dropped: { links: 0, special: 0, names: [] },
          };
        h.volumes.set(name, Buffer.concat(parts));
        return {
          ok: true,
          error: "",
          bytesWritten: 0,
          sha256: "",
          dropped: { links: 0, special: 0, names: [] },
        };
      },
      exportFiles: async function* (slug: string, source?: boolean) {
        h.calls.push(`${source ? "exportCheckout" : "exportFiles"}:${slug}`);
        yield (source ? h.checkout : h.files) ?? emptyTar();
      },
      importFiles: async (
        slug: string,
        _wipe: boolean,
        chunks: AsyncIterable<Buffer>,
        source?: boolean,
      ) => {
        h.calls.push(`${source ? "importCheckout" : "importFiles"}:${slug}`);
        const parts: Buffer[] = [];
        for await (const c of chunks) parts.push(Buffer.from(c));
        h[source ? "checkout" : "files"] = Buffer.concat(parts);
        return { ok: true, error: "" };
      },
      readFile: async () => {
        if (h.files) return { content: "" };
        throw Object.assign(new Error("5 NOT_FOUND: no such file"), {
          code: 5,
        });
      },
      writeFile: async (_slug: string, path: string) => {
        h.files = tarWith(`files/${path}`, "");
      },
      listInstances: async () => [],
      close: () => {},
    };
    return conn as unknown as AgentConnection;
  });
}

export const asOwner = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

export async function row() {
  const [r] = await db.select().from(appsTable).where(eq(appsTable.id, APP));
  return r;
}

export async function teardownsQueuedOn(serverId: string) {
  return db
    .select({ key: pendingTeardowns.deployKey })
    .from(pendingTeardowns)
    .where(eq(pendingTeardowns.serverId, serverId));
}

export async function seedMovable(serverId = SRV_A) {
  await seedApp(db, { id: APP, slug: SLUG, source: "docker-image", serverId });
  await db
    .update(appsTable)
    .set({ dockerImage: "nginx:1", repoUrl: null, repoRepo: null })
    .where(eq(appsTable.id, APP));
  await pg.exec(
    `insert into app_volumes (volume_id, app_id, position, type, name, mount_path, read_only)
       values ('vol_1', '${APP}', 0, 'named', 'data', '/data', false)`,
  );
}

export const SINGLE_YAML = `services:
  app:
    image: nginx:1
    volumes:
      - ${VOL}:/data
volumes:
  ${VOL}:
    name: ${VOL}
`;

export const quiet = () => {};
export const collect = (into: string[]) => (level: string, text: string) =>
  void into.push(`${level}: ${text}`);

export async function pendingMove(opts: { from?: string; to?: string } = {}) {
  await seedMovable(opts.to ?? SRV_B);
  await db
    .update(appsTable)
    .set({ migrateFromServerId: opts.from ?? SRV_A })
    .where(eq(appsTable.id, APP));
}

export async function latestDeployment(status: "ready" | "building") {
  await seedDeployment(db, {
    id: "dpl_mv",
    appId: APP,
    status,
    serverId: SRV_B,
    environment: "production",
  });
  await db.update(appsTable).set({ latestDeploymentId: "dpl_mv" });
}

export const T1 = "2026-01-02T00:00:00.000Z";
const STACK_YAML = `services:
  web:
    build: .
    image: deplo/mv-web:rel1
    volumes:
      - ./data:/app/data
`;
export const WRITTEN = tarWith("files/data/app.db", "ROWS");

// A stack built from its source, writing in its ./data: it ran on A, and its new release is on B.
export async function pendingStackMove(commitA: string, commitB: string) {
  await seedApp(db, {
    id: APP,
    slug: SLUG,
    serverId: SRV_B,
    compose: STACK_YAML,
  });
  await db
    .update(appsTable)
    .set({ migrateFromServerId: SRV_A })
    .where(eq(appsTable.id, APP));
  await seedDeployment(db, {
    id: "dpl_a",
    appId: APP,
    serverId: SRV_A,
    commitSha: commitA,
    createdAt: T0,
    startedAt: T0,
  });
  await seedDeployment(db, {
    id: "dpl_b",
    appId: APP,
    serverId: SRV_B,
    commitSha: commitB,
    createdAt: T1,
    startedAt: T1,
  });
  const A = host({ stackYaml: STACK_YAML, running: true, checkout: WRITTEN });
  const B = host({ stackYaml: STACK_YAML, running: true });
  fleet({ [SRV_A]: A, [SRV_B]: B });
  return { A, B };
}

/** Registers the database, the fakes and what each test starts from. */
export function serverMoveFixture(): void {
  before(async () => {
    ({ db, pg } = await makeTestDb());
    __setTestDb(db);
    __setRunnerForTest(async () => {});
  });

  after(async () => {
    __resetTestDb();
    __setAgentConnectorForTest();
    __resetQueueForTest();
    await pg.close();
  });

  beforeEach(async () => {
    await pg.exec(TRUNCATE_PROJECT_GRAPH);
    await pg.exec(TRUNCATE_IDENTITY);
    await pg.exec(
      `truncate table activities, pending_teardowns, ip_assignments restart identity cascade;`,
    );
    await seedIdentity(db, {
      users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
    });
    await seedServer(db, SRV_A);
    await seedServer(db, SRV_B);
    await seedServer(db, SRV_C);
    await db
      .update(serversTable)
      .set({ ip: "10.0.0.2", host: "10.0.0.2" })
      .where(eq(serversTable.id, SRV_B));
    await db
      .update(serversTable)
      .set({ ip: "10.0.0.3", host: "10.0.0.3" })
      .where(eq(serversTable.id, SRV_C));
    __setAgentConnectorForTest();
  });
}
