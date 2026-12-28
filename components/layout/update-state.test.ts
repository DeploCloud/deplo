import { test } from "node:test";
import assert from "node:assert/strict";

import {
  upstreamUpdate,
  whileUnreachable,
  type RunningUpdate,
} from "./update-state";

const info = (over = {}) => ({
  updateAvailable: false,
  next: null,
  current: "0.9.0",
  securityFix: null,
  dev: null,
  ...over,
});

test("nothing to install gives no chip", () => {
  assert.equal(upstreamUpdate(info()), null);
});

test("a release is the target", () => {
  assert.equal(
    upstreamUpdate(info({ updateAvailable: true, next: "v0.9.1" }))?.target,
    "v0.9.1",
  );
});

test("developer mode's commit is the target, as Update installs it", () => {
  const dev = { sha: "45b93052b1234567", blocked: null };
  assert.equal(
    upstreamUpdate(info({ updateAvailable: true, dev }))?.target,
    "commit 45b9305",
  );
});

test("a blocked commit is not offered", () => {
  const dev = { sha: "45b93052b1234567", blocked: "needs v0.9.1 first" };
  assert.equal(upstreamUpdate(info({ dev })), null);
});

test("Deplo going quiet near the restart reads as the new version starting", () => {
  const step = (step: RunningUpdate["step"], commit: string | null = null) =>
    whileUnreachable({
      version: "0.5.0",
      commit,
      logPath: null,
      actor: null,
      mine: true,
      stalled: false,
      step,
      startedAt: 0,
      typicalSeconds: 90,
    }).step;
  assert.equal(step("check"), "check", "one lost read early on says nothing");
  assert.equal(step("download"), "start");
  assert.equal(step("restart"), "start");
  assert.equal(step("backup"), "backup");
  assert.equal(step("backup", "abc1234"), "start", "a commit has no download");
});
