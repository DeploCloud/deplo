import { test } from "node:test";
import assert from "node:assert/strict";
import { channelSteps } from "@/components/settings/updates/update-prefs";

test("a channel change turns developer mode off first and on last", () => {
  assert.deepEqual(channelSteps("stable", "canary"), [{ canary: true }]);
  assert.deepEqual(channelSteps("canary", "stable"), [{ canary: false }]);
  assert.deepEqual(channelSteps("stable", "developer"), [
    { canary: true },
    { developer: true },
  ]);
  assert.deepEqual(channelSteps("developer", "stable"), [
    { developer: false },
    { canary: false },
  ]);
  assert.deepEqual(channelSteps("developer", "canary"), [{ developer: false }]);
  assert.deepEqual(channelSteps("canary", "developer"), [{ developer: true }]);
  assert.deepEqual(channelSteps("canary", "canary"), []);
});
