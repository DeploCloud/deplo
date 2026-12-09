import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { seedApp } from "../app-graph-test-helpers";
import { seedDatabase } from "../backup-test-helpers";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { activities } from "../../db/schema/control-plane/activity";
import { AgentOfflineError } from "../../infra/agent-client/errors";
import {
  ExportRefusedError,
  exportFailureStatus,
  openAppImage,
  openAppUpload,
  openDatabaseDump,
  openWorkloadData,
} from "./data-stream";
import { as, resetExportFixture, uploadArchive } from "./export-test-helpers";
import type { BackupRequest } from "../../agent/gen/index.deplo.agent.v1";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let db: TestDb;
let pg: PGlite;

let dataDir = "";
const priorDataDir = process.env.DEPLO_DATA_DIR;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  dataDir = mkdtempSync(join(tmpdir(), "deplo-export-"));
  process.env.DEPLO_DATA_DIR = dataDir;
});

after(async () => {
  __resetTestDb();
  await pg.close();
  if (priorDataDir === undefined) delete process.env.DEPLO_DATA_DIR;
  else process.env.DEPLO_DATA_DIR = priorDataDir;
  rmSync(dataDir, { recursive: true, force: true });
});

beforeEach(() => resetExportFixture(db, pg));

async function drain(chunks: AsyncIterable<Buffer>): Promise<string> {
  const parts: Buffer[] = [];
  for await (const c of chunks) parts.push(c);
  return Buffer.concat(parts).toString();
}

const RECIPIENT =
  "age1qyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqs3290gq";

function dumpingAgent(asked: BackupRequest[]) {
  return async () =>
    ({
      async hello() {
        return { capabilities: ["backup", "backup-store"] };
      },
      async *backup(req: BackupRequest) {
        asked.push(req);
        yield { data: Buffer.from("encrypted ") };
        yield { data: Buffer.from("dump") };
        yield { result: { ok: true, error: "" } };
      },
      close() {},
    }) as unknown as AgentConnection;
}

async function imageApp() {
  await seedApp(db, {
    id: "prj_img",
    teamId: TEAM_A,
    source: "docker-image",
    repo: null,
  });
  await db
    .update(appsTable)
    .set({ dockerImage: "acme-api:local" })
    .where(eq(appsTable.id, "prj_img"));
}

test("the data stream refuses a volume the named workload does not mount", async () => {
  await assert.rejects(
    () =>
      as(USER_1, TEAM_A, () =>
        openWorkloadData(
          { kind: "database", id: "db_main" },
          { volume: "deplo-postgres" },
        ),
      ),
    (e: unknown) => e instanceof ExportRefusedError && e.status === 404,
  );
});

test("the data stream does not answer for another team's workload", async () => {
  await assert.rejects(
    () =>
      as(USER_1, TEAM_A, () =>
        openWorkloadData(
          { kind: "app", id: "prj_other" },
          { volume: "deplo-prj_other-data" },
        ),
      ),
    (e: unknown) => e instanceof ExportRefusedError && e.status === 404,
  );
});

test("the data stream asks the owning server for a volume the workload does mount", async () => {
  await assert.rejects(
    () =>
      as(USER_1, TEAM_A, () =>
        openWorkloadData(
          { kind: "database", id: "db_main" },
          { volume: "deplo-db-main_db-main-data" },
        ),
      ),
    (e: unknown) => !(e instanceof ExportRefusedError),
  );
});

test("the data stream hands over an app's uploaded archive byte for byte", async () => {
  await uploadArchive("prj_web", "the site");
  const { chunks, close } = await as(USER_1, TEAM_A, () =>
    openAppUpload({ kind: "app", id: "prj_web" }),
  );
  try {
    assert.equal(await drain(chunks), "the site");
  } finally {
    close();
  }
});

test("the data stream does not hand over another team's archive", async () => {
  await uploadArchive("prj_other", "not yours");
  await assert.rejects(
    () =>
      as(USER_1, TEAM_A, () => openAppUpload({ kind: "app", id: "prj_other" })),
    (e: unknown) => e instanceof ExportRefusedError && e.status === 404,
  );
});

test("the data stream answers 404 for an app with no archive", async () => {
  await assert.rejects(
    () =>
      as(USER_1, TEAM_A, () => openAppUpload({ kind: "app", id: "prj_web" })),
    (e: unknown) => e instanceof ExportRefusedError && e.status === 404,
  );
});

test("the data stream dumps a database through its engine, encrypted to the caller's key", async () => {
  const asked: BackupRequest[] = [];
  __setAgentConnectorForTest(dumpingAgent(asked));
  try {
    const { chunks } = await as(USER_1, TEAM_A, () =>
      openDatabaseDump({ kind: "database", id: "db_main" }, RECIPIENT),
    );
    assert.equal(await drain(chunks), "encrypted dump");
    assert.equal(asked.length, 1);
    assert.equal(asked[0].streamOut, true);
    assert.equal(asked[0].ageRecipient, RECIPIENT);
    assert.equal(asked[0].database?.container, "db-main");
    assert.equal(asked[0].database?.projectId, "db_main");
  } finally {
    __setAgentConnectorForTest();
  }
});

test("the data stream dumps only a database, and only to an age key", async () => {
  for (const [ref, recipient] of [
    [{ kind: "app", id: "prj_web" }, RECIPIENT],
    [{ kind: "database", id: "db_main" }, "not-a-key"],
  ] as const)
    await assert.rejects(
      () => as(USER_1, TEAM_A, () => openDatabaseDump(ref, recipient)),
      (e: unknown) => e instanceof ExportRefusedError && e.status === 400,
    );
});

test("the data stream does not dump another team's database", async () => {
  await seedDatabase(db, { id: "db_theirs", name: "theirs", teamId: TEAM_B });
  await assert.rejects(
    () =>
      as(USER_1, TEAM_A, () =>
        openDatabaseDump({ kind: "database", id: "db_theirs" }, RECIPIENT),
      ),
    (e: unknown) => e instanceof ExportRefusedError && e.status === 404,
  );
});

test("the data stream hands over the image an app runs, from its own server", async () => {
  await imageApp();
  const asked: { server: string; ref: string; removeAfter: boolean }[] = [];
  __setAgentConnectorForTest(
    async (server) =>
      ({
        exportImage: (ref: string, removeAfter: boolean) => {
          asked.push({ server, ref, removeAfter });
          return (async function* () {
            yield Buffer.from("image-bytes");
          })();
        },
        close() {},
      }) as unknown as AgentConnection,
  );
  try {
    const { chunks, close } = await as(USER_1, TEAM_A, () =>
      openAppImage({ kind: "app", id: "prj_img" }, "acme-api:local"),
    );
    try {
      assert.equal(await drain(chunks), "image-bytes");
    } finally {
      close();
    }
    assert.deepEqual(asked, [
      { server: "srv_1", ref: "acme-api:local", removeAfter: false },
    ]);
  } finally {
    __setAgentConnectorForTest();
  }
});

test("the data stream refuses an image the named app does not run", async () => {
  await imageApp();
  await assert.rejects(
    () =>
      as(USER_1, TEAM_A, () =>
        openAppImage({ kind: "app", id: "prj_img" }, "postgres:16"),
      ),
    (e: unknown) => e instanceof ExportRefusedError && e.status === 404,
  );
  await assert.rejects(
    () =>
      as(USER_1, TEAM_A, () =>
        openAppImage({ kind: "app", id: "prj_other" }, "acme-api:local"),
      ),
    (e: unknown) => e instanceof ExportRefusedError && e.status === 404,
  );
});

test("handing data over is written to Activity, once per sitting", async () => {
  await uploadArchive("prj_web", "the site");
  for (let i = 0; i < 2; i++) {
    const { chunks, close } = await as(USER_1, TEAM_A, () =>
      openAppUpload({ kind: "app", id: "prj_web" }),
    );
    await drain(chunks);
    close();
  }
  const rows = await db
    .select({ message: activities.message })
    .from(activities)
    .where(eq(activities.teamId, TEAM_A));
  assert.equal(rows.filter((r) => /another Deplo/.test(r.message)).length, 1);
});

test("a failed export says what failed: only a real absence answers 404", () => {
  const grpc = (code: number) => Object.assign(new Error("agent"), { code });
  const at = (e: unknown) => exportFailureStatus(e, 403);
  assert.equal(at(new ExportRefusedError("no", 400)), 400);
  assert.equal(at(grpc(5)), 404);
  assert.equal(at(Object.assign(new Error("gone"), { code: "ENOENT" })), 404);
  assert.equal(at(grpc(7)), 403);
  assert.equal(at(grpc(14)), 503);
  assert.equal(
    at(new AgentOfflineError("srv_1")),
    503,
    "offline is no refusal",
  );
  assert.equal(at(grpc(13)), 502);
  assert.equal(at(new Error("a token limited to one project")), 403);
  assert.equal(exportFailureStatus(new Error("the dump failed"), 502), 502);
});
