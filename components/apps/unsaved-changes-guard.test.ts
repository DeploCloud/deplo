import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { holdLeaving, leavePage } from "./unsaved-changes-guard";

test("a way out that is not a link waits for the unsaved changes' answer", () => {
  const went: string[] = [];
  let asked: (() => void) | null = null;

  const release = holdLeaving((leave) => (asked = leave));
  leavePage(() => went.push("idra"));
  assert.deepEqual(went, [], "the edit is still on screen");
  asked!();
  assert.deepEqual(went, ["idra"], "Leave goes where they were going");

  release();
  leavePage(() => went.push("beta"));
  assert.deepEqual(went, ["idra", "beta"], "a saved page lets go at once");
});

test("the palette and both team switchers leave through it", () => {
  for (const file of [
    "components/command-palette/command-palette/palette-body.tsx",
    "components/layout/team-switcher.tsx",
    "components/layout/mobile-more-panel.tsx",
  ])
    assert.match(readFileSync(file, "utf8"), /leavePage\(\(\) =>/, file);
});
