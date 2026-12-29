import { test } from "node:test";
import assert from "node:assert/strict";

import { runningIds, shownStatus, withLiveStatus } from "./status-overlay";

test("a deployment the server says is over is not still shown building", () => {
  const overlay = new Map([["a", "building"]]);
  assert.equal(shownStatus(overlay, "a", "ready", false), "ready");
  assert.equal(shownStatus(overlay, "a", "queued", true), "building");
  assert.equal(shownStatus(overlay, "b", "queued", true), "queued");
});

test("keeps only ids on screen plus the one just reported", () => {
  const prev = new Map([
    ["gone", "building"],
    ["kept", "queued"],
  ]);
  const next = withLiveStatus(prev, "new", "building", new Set(["kept"]));
  assert.deepEqual(
    [...next],
    [
      ["kept", "queued"],
      ["new", "building"],
    ],
  );
});

test("an unchanged status returns the same map", () => {
  const prev = new Map([["a", "ready"]]);
  assert.equal(withLiveStatus(prev, "a", "ready", new Set()), prev);
});

test("each app's newest finished deployment is the one it runs, a preview's never", () => {
  const row = (
    id: string,
    appId: string,
    status: string,
    prNumber?: number,
  ) => ({
    id,
    appId,
    status,
    prNumber,
  });
  assert.deepEqual(
    [
      ...runningIds([
        row("a_bad", "a", "error"),
        row("a_pr", "a", "ready", 7),
        row("a_live", "a", "ready"),
        row("b_live", "b", "ready"),
        row("a_old", "a", "ready"),
      ]),
    ],
    ["a_live", "b_live"],
  );
});
