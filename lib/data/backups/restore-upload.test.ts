import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { apps } from "../../db/schema/control-plane/apps";
import { hasPendingLock, holdKeyedLock } from "../keyed-mutex";
import { applyTeamSuspension } from "../team-lifecycle/suspension";
import { seedDatabase, TRUNCATE_BACKUPS } from "../backup-test-helpers";
import { prepareUploadRestore, uploadRestoreRefusal } from "./upload-restore";

let db: TestDb;
let pg: PGlite;

const USER_VIEWER = "user_viewer";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_BACKUPS}${TRUNCATE_IDENTITY}
    truncate table suspension_running, app_build_method_settings, app_build, apps, servers
      restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: USER_VIEWER,
        teamId: TEAM_A,
        role: "member",
        capabilities: ["view", "manage_backups"],
      },
    ],
  });
  await seedServer(db);
  await seedApp(db, { id: "prj_1", teamId: TEAM_A });
  await seedApp(db, { id: "prj_other", teamId: TEAM_B });
  await seedDatabase(db, { id: "db_1", name: "main" });
});

const asUser1 = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const asViewer = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_VIEWER, teamId: TEAM_A }, fn);

function bodyOf(bytes: Buffer): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

function appArtifact(): Buffer {
  const tar = Buffer.alloc(4096);
  tar.write("volumes/data/deplo.db", 0);
  tar.write("ustar", 257);
  return zlib.gzipSync(tar);
}

function databaseArtifact(): Buffer {
  const dump = Buffer.alloc(4096);
  dump.write("PGDMP", 0);
  return zlib.gzipSync(dump);
}

async function encryptedAppArtifact(): Promise<{
  artifact: Buffer;
  key: string;
}> {
  const age = await import("age-encryption");
  const key = await age.generateX25519Identity();
  const encrypter = new age.Encrypter();
  encrypter.addRecipient(await age.identityToRecipient(key));
  return { artifact: Buffer.from(await encrypter.encrypt(appArtifact())), key };
}

test("a member without restore_backups is refused", async () => {
  await assert.rejects(
    () =>
      asViewer(() =>
        prepareUploadRestore({
          kind: "app",
          targetId: "prj_1",
          recoveryKey: "",
          body: bodyOf(appArtifact()),
        }),
      ),
    /permission|not allowed/i,
  );
});

test("an app in another team is not found, not refused", async () => {
  await assert.rejects(
    () =>
      asUser1(() =>
        prepareUploadRestore({
          kind: "app",
          targetId: "prj_other",
          recoveryKey: "",
          body: bodyOf(appArtifact()),
        }),
      ),
    /not found/i,
  );
});

test("a file that is not a backup artifact never reaches the agent", async () => {
  await assert.rejects(
    () =>
      asUser1(() =>
        prepareUploadRestore({
          kind: "app",
          targetId: "prj_1",
          recoveryKey: "",
          body: bodyOf(Buffer.from("PK a zip of holiday photos")),
        }),
      ),
    /not a backup artifact/,
  );
});

test("an empty upload is refused", async () => {
  await assert.rejects(
    () =>
      asUser1(() =>
        prepareUploadRestore({
          kind: "app",
          targetId: "prj_1",
          recoveryKey: "",
          body: bodyOf(Buffer.alloc(0)),
        }),
      ),
    /is empty/,
  );
});

test("a database dump aimed at an app is refused before anything is wiped", async () => {
  await assert.rejects(
    () =>
      asUser1(() =>
        prepareUploadRestore({
          kind: "app",
          targetId: "prj_1",
          recoveryKey: "",
          body: bodyOf(databaseArtifact()),
        }),
      ),
    /not an app backup/,
  );
});

test("an app archive aimed at a database is refused", async () => {
  await assert.rejects(
    () =>
      asUser1(() =>
        prepareUploadRestore({
          kind: "database",
          targetId: "db_1",
          recoveryKey: "",
          body: bodyOf(appArtifact()),
        }),
      ),
    /app backup, not a database dump/,
  );
});

test("an encrypted artifact with no key, and with a wrong one, are told apart", async () => {
  const { artifact } = await encryptedAppArtifact();
  await assert.rejects(
    () =>
      asUser1(() =>
        prepareUploadRestore({
          kind: "app",
          targetId: "prj_1",
          recoveryKey: "",
          body: bodyOf(artifact),
        }),
      ),
    /Paste the recovery key/,
  );

  await assert.rejects(
    () =>
      asUser1(() =>
        prepareUploadRestore({
          kind: "app",
          targetId: "prj_1",
          recoveryKey: "not-a-key",
          body: bodyOf(artifact),
        }),
      ),
    /not a recovery key/,
  );

  const other = await encryptedAppArtifact();
  await assert.rejects(
    () =>
      asUser1(() =>
        prepareUploadRestore({
          kind: "app",
          targetId: "prj_1",
          recoveryKey: other.key,
          body: bodyOf(artifact),
        }),
      ),
    /does not open this file/,
  );
});

test("a refusal releases the lock, so the next attempt is judged on its own", async () => {
  await assert.rejects(
    () =>
      asUser1(() =>
        prepareUploadRestore({
          kind: "app",
          targetId: "prj_1",
          recoveryKey: "",
          body: bodyOf(databaseArtifact()),
        }),
      ),
    /not an app backup/,
  );
  await assert.rejects(
    () =>
      asUser1(() =>
        prepareUploadRestore({
          kind: "app",
          targetId: "prj_1",
          recoveryKey: "",
          body: bodyOf(databaseArtifact()),
        }),
      ),
    /not an app backup/,
  );
});

// A restore and a deploy of one app must never overlap: the deploy would start it on a half-written volume.
test("an upload restore is refused while the app is busy, and frees the app when refused", async () => {
  const release = await holdKeyedLock("app-lifecycle:prj_1");
  const upload = (body: Buffer) =>
    asUser1(() =>
      prepareUploadRestore({
        kind: "app",
        targetId: "prj_1",
        recoveryKey: "",
        body: bodyOf(body),
      }),
    );
  await assert.rejects(upload(appArtifact()), /busy with a deploy/);
  release();
  await new Promise((r) => setImmediate(r));

  await assert.rejects(upload(databaseArtifact()), /not an app backup/);
  await new Promise((r) => setImmediate(r));
  assert.equal(hasPendingLock("app-lifecycle:prj_1"), false);
});

// Each taking the lock the other waits for would leave the App locked until Deplo restarts.
test("an upload restore takes its locks in the order a restore from a backup does", async () => {
  const release = await holdKeyedLock("restore:prj_1");
  const upload = asUser1(() =>
    prepareUploadRestore({
      kind: "app",
      targetId: "prj_1",
      recoveryKey: "",
      body: bodyOf(databaseArtifact()),
    }),
  );
  void upload.catch(() => {});
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(hasPendingLock("app-lifecycle:prj_1"), false);
  release();
  await assert.rejects(upload, /not an app backup/);
});

test("an app with no stack on its host refuses an uploaded archive", () => {
  assert.match(
    uploadRestoreRefusal({ kind: "app", project: { composeYaml: "" } })
      ?.message ?? "",
    /never been deployed/,
  );
  assert.match(
    uploadRestoreRefusal({ kind: "app" })?.message ?? "",
    /never been deployed/,
  );
});

test("an app with a live stack proceeds, and a database is never in scope", () => {
  assert.equal(
    uploadRestoreRefusal({
      kind: "app",
      project: { composeYaml: "services: {}" },
    }),
    null,
  );
  assert.equal(uploadRestoreRefusal({ kind: "database" }), null);
});

test("an App restored from a file is rendered again once the restore is over, as from a backup", async () => {
  await db.update(apps).set({
    source: "compose",
    compose: "services:\n  api:\n    image: nginx\n",
    repoUrl: null,
    repoRepo: null,
  });
  const calls: string[] = [];
  let ok = true;
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({
          capabilities: ["backup", "backup-store", "backup-untrusted-config"],
        }),
        readStack: async () => ({ exists: true, yaml: "services: {}\n" }),
        restoreFrom: async function* () {
          calls.push("restore");
          yield { result: { ok, error: ok ? "" : "disk full" } };
        },
        reroute: async () => {
          calls.push("reroute");
          return { ok: true, error: "" };
        },
        close() {},
      }) as unknown as AgentConnection,
  );
  try {
    for (const expected of [["restore", "reroute"], ["restore"]]) {
      calls.length = 0;
      const { events } = await asUser1(() =>
        prepareUploadRestore({
          kind: "app",
          targetId: "prj_1",
          recoveryKey: "",
          body: bodyOf(appArtifact()),
        }),
      );
      await asUser1(async () => {
        for await (const ev of events) void ev;
      });
      assert.deepEqual(calls, expected);
      ok = false;
    }
  } finally {
    __setAgentConnectorForTest();
  }
});

test("an upload restore running when the suspension arrives does not bring the App back up", async () => {
  const calls: string[] = [];
  const suspend = () => applyTeamSuspension(TEAM_A, { actor: "staff" });
  const act = (what: string) => async () => {
    calls.push(what);
    return { ok: true, error: "" };
  };
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({
          capabilities: ["backup", "backup-store", "backup-untrusted-config"],
        }),
        readStack: async () => ({ exists: true, yaml: "services: {}\n" }),
        restoreFrom: async function* () {
          await suspend();
          calls.push("restored");
          yield { result: { ok: true, error: "", path: "" } };
        },
        reroute: act("reroute"),
        stopStack: act("stop"),
        close() {},
      }) as unknown as AgentConnection,
  );
  try {
    const { events } = await asUser1(() =>
      prepareUploadRestore({
        kind: "app",
        targetId: "prj_1",
        recoveryKey: "",
        body: bodyOf(appArtifact()),
      }),
    );
    await asUser1(async () => {
      for await (const ev of events) void ev;
    });
    assert.deepEqual(calls.slice(calls.indexOf("restored")), [
      "restored",
      "stop",
    ]);
    const [app] = await db.select().from(apps).where(eq(apps.id, "prj_1"));
    assert.equal(app!.status, "idle");
  } finally {
    __setAgentConnectorForTest();
  }
});

// Closing the tab used to cut the restore halfway, with the live data already wiped.
test("leaving the page cancels an upload, never a restore that has the whole file", async () => {
  let resume = () => {};
  let closed = 0;
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({
          capabilities: ["backup", "backup-store", "backup-untrusted-config"],
        }),
        readStack: async () => ({ exists: true, yaml: "services: {}\n" }),
        restoreFrom: async function* (
          _header: unknown,
          chunks: AsyncIterable<Buffer>,
        ) {
          yield { log: { level: "info", text: "receiving" } };
          for await (const c of chunks) void c;
          yield { log: { level: "info", text: "restoring" } };
          await new Promise<void>((r) => (resume = r));
          if (closed) throw new Error("canceled");
          yield { result: { ok: true, error: "" } };
        },
        reroute: async () => ({ ok: true, error: "" }),
        close: () => closed++,
      }) as unknown as AgentConnection,
  );
  const status = async () =>
    (await db.select().from(apps).where(eq(apps.id, "prj_1")))[0]!.status;
  const start = (body: ReadableStream<Uint8Array>) =>
    asUser1(() =>
      prepareUploadRestore({
        kind: "app",
        targetId: "prj_1",
        recoveryKey: "",
        body,
      }),
    );
  const stillSending = new ReadableStream<Uint8Array>({
    start: (c) => c.enqueue(Buffer.concat([appArtifact(), Buffer.alloc(2e5)])),
  });
  try {
    const half = await start(stillSending);
    await half.events.next();
    closed = 0;
    await asUser1(half.abandon);
    assert.equal(await status(), "error");
    assert.ok(closed > 0, "the agent never gets the rest");

    const whole = await start(bodyOf(appArtifact()));
    await whole.events.next();
    await whole.events.next();
    closed = 0;
    const left = asUser1(whole.abandon);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(closed, 0, "the restore goes on");
    resume();
    await left;
    assert.equal(await status(), "active");
  } finally {
    __setAgentConnectorForTest();
  }
});
