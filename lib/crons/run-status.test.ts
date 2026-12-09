import { test } from "node:test";
import assert from "node:assert/strict";

import { messagesFor } from "../i18n/catalog";
import { CRON_RUN_STATUS } from "./run-status";

const { runStatus, runNote } = messagesFor("en").crons;

test("every run status has a label, and a run lost with its server says so and points at Run now", () => {
  assert.deepEqual(Object.keys(CRON_RUN_STATUS).sort(), [
    "failed",
    "lost",
    "running",
    "server_lost",
    "skipped",
    "succeeded",
    "timedout",
  ]);
  for (const meta of Object.values(CRON_RUN_STATUS))
    assert.ok(runStatus[meta.label]);
  const lost = CRON_RUN_STATUS.server_lost;
  assert.equal(runStatus[lost.label], "Lost: its server stopped");
  const note = lost.note ? runNote[lost.note] : "";
  assert.match(note, /never runs a lost run again on its own/);
  assert.match(note, /Run now/);
  assert.ok(note.length <= 200, "a muted paragraph caps at 200");
});
