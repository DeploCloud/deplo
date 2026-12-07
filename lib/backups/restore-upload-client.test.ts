import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import { __resetServerConnectionForTests } from "../server-connection";
import {
  uploadRestore,
  type RestoreUploadEvent,
} from "./restore-upload-client";

type Reply = { status: number; body: string };
let reply: Reply;
let opened: { url: string; headers: Record<string, string> } | null;

class FakeXhr {
  status = 0;
  responseText = "";
  upload: { onprogress?: (e: unknown) => void } = {};
  onprogress?: () => void;
  onload?: () => void;
  onerror?: () => void;
  private headers: Record<string, string> = {};
  open(_method: string, url: string) {
    opened = { url, headers: this.headers };
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send() {
    queueMicrotask(() => {
      this.status = reply.status;
      this.responseText = reply.body;
      this.onload?.();
    });
  }
}

const g = globalThis as { XMLHttpRequest?: unknown };
const realXhr = g.XMLHttpRequest;
const file = new File(["archive"], "backup.tar.gz");
const lines = (...messages: object[]) =>
  messages.map((m) => JSON.stringify(m)).join("\n") + "\n";

beforeEach(async () => {
  await __resetServerConnectionForTests();
  g.XMLHttpRequest = FakeXhr;
  opened = null;
});

afterEach(async () => {
  g.XMLHttpRequest = realXhr;
  await __resetServerConnectionForTests();
});

test("a restore succeeds only on the server's own verdict, with its log lines passed on", async () => {
  reply = {
    status: 200,
    body: lines({ text: "restoring volume data" }, { ok: true }),
  };
  const events: RestoreUploadEvent[] = [];
  await uploadRestore(
    { kind: "database", id: "db 1" },
    file,
    "  AGE-SECRET-KEY-1X  ",
    (e) => events.push(e),
  );
  assert.equal(opened?.url, "/api/backups/restore-upload?database=db%201");
  assert.equal(opened?.headers["X-Recovery-Key"], "AGE-SECRET-KEY-1X");
  assert.deepEqual(events, [{ line: "restoring volume data" }]);

  reply = { status: 200, body: lines({ ok: true }) };
  await uploadRestore({ kind: "app", id: "prj_1" }, file, "   ", () => {});
  assert.equal(opened?.url, "/api/backups/restore-upload?app=prj_1");
  assert.equal("X-Recovery-Key" in opened!.headers, false);
});

test("a stream that ends without a verdict is a failure, never a success", async () => {
  reply = { status: 200, body: lines({ text: "restoring volume data" }) };
  await assert.rejects(
    () => uploadRestore({ kind: "app", id: "prj_1" }, file, "", () => {}),
    /dropped before the restore reported its result/,
  );
});

test("a refused restore surfaces the server's reason", async () => {
  reply = {
    status: 200,
    body: lines({
      ok: false,
      error: "That recovery key does not open this backup",
    }),
  };
  await assert.rejects(
    () => uploadRestore({ kind: "app", id: "prj_1" }, file, "", () => {}),
    /does not open this backup/,
  );
  reply = { status: 403, body: JSON.stringify({ error: "Not allowed" }) };
  await assert.rejects(
    () => uploadRestore({ kind: "app", id: "prj_1" }, file, "", () => {}),
    /Not allowed/,
  );
});
