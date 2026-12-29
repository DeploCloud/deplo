import { test } from "node:test";
import assert from "node:assert/strict";

import { panelFollower } from "./follow-panel";

const leavesAt = (answers: string) => {
  const leave = panelFollower(0);
  return [...answers].findIndex((a, i) => leave(a === "+", (i + 1) * 3000));
};

test("the page waits for the restart that follows the ports, then for a steady answer", () => {
  assert.equal(leavesAt("--++++--+-+++"), 12);
});

test("without a restart it leaves once the old address has been dead for 90 seconds", () => {
  assert.equal(leavesAt("+".repeat(40)), 30);
});

test("an address that never answers is never opened", () => {
  assert.equal(leavesAt("-".repeat(60)), -1);
});
