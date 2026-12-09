import { test } from "node:test";
import assert from "node:assert/strict";

import type {
  BackupRequest,
  RestoreRequest,
} from "../../agent/gen/index.deplo.agent.v1";
import { backupRpc } from "./backup-rpc";
import { BACKUP_DEADLINE_MS, RESTORE_DEADLINE_MS } from "./deadlines";
import type { AgentChannel } from "./mtls-channel";

const MINUTE = 60_000;

// The agent downloads and checks an artifact before applying it, so a restore gets the longer deadline.
test("restore calls get the restore deadline, backups keep theirs", () => {
  const seen: Record<string, number> = {};
  const call = (name: string) => (_req: unknown, opts: { deadline: Date }) => {
    seen[name] = opts.deadline.getTime() - Date.now();
    return { on() {}, cancel() {}, write() {}, end() {} };
  };
  const rpc = backupRpc({
    client: {
      backup: call("backup"),
      restore: call("restore"),
      restoreFrom: (opts: { deadline: Date }) =>
        call("restoreFrom")(null, opts),
    },
  } as unknown as AgentChannel);
  rpc.backup({} as BackupRequest);
  rpc.restore({} as RestoreRequest);
  rpc.restoreFrom({} as never, (async function* () {})());
  assert.ok(Math.abs(seen.backup - BACKUP_DEADLINE_MS) < MINUTE);
  assert.ok(Math.abs(seen.restore - RESTORE_DEADLINE_MS) < MINUTE);
  assert.ok(Math.abs(seen.restoreFrom - RESTORE_DEADLINE_MS) < MINUTE);
  assert.ok(RESTORE_DEADLINE_MS > BACKUP_DEADLINE_MS);
});

// A connection over an agent link closes nothing: only cancelling the call stops the agent's copy (eu, 24 Nov 2026).
test("an aborted backup cancels its calls to the agent", () => {
  const cancelled: string[] = [];
  const call = (name: string) => () => ({
    on() {},
    cancel: () => void cancelled.push(name),
    write: () => true,
    end() {},
    once() {},
    off() {},
  });
  const rpc = backupRpc({
    client: {
      backup: call("backup"),
      writeStoreFile: call("writeStoreFile"),
    },
  } as unknown as AgentChannel);
  const abort = new AbortController();
  rpc.backup({} as BackupRequest, abort.signal);
  void rpc
    .writeStoreFile({} as never, false, (async function* () {})(), abort.signal)
    .catch(() => {});
  assert.deepEqual(cancelled, []);
  abort.abort();
  assert.deepEqual(cancelled.sort(), ["backup", "writeStoreFile"]);
});
