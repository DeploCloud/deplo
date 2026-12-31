import test from "node:test";
import assert from "node:assert/strict";
import { nextTip } from "./sidebar-tips";

const ctx = {
  hasSecondFactor: false,
  capabilities: [],
  isAdmin: false,
  announceV1: false,
};

test("the two-factor nudge shows for an account without one", () => {
  assert.equal(nextTip([], ctx)?.id, "two-factor");
});

test("an account with a second factor sees nothing", () => {
  assert.equal(nextTip([], { ...ctx, hasSecondFactor: true }), null);
});

test("a dismissed card never comes back", () => {
  assert.equal(nextTip(["two-factor"], ctx), null);
});

test("the 1.0 card comes first, then gives its place back", () => {
  const v1 = { ...ctx, announceV1: true };
  assert.equal(nextTip([], v1)?.id, "v1");
  assert.equal(nextTip(["v1"], v1)?.id, "two-factor");
});
