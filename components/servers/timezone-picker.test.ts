import { test } from "node:test";
import assert from "node:assert/strict";

import { allTimezones } from "./timezone-picker";

test("UTC can be picked, once, though this engine's own list may leave it out", () => {
  const zones = allTimezones();
  assert.equal(zones.filter((z) => z === "UTC").length, 1);
  assert.ok(zones.includes("Europe/Rome"));
});
