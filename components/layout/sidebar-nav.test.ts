import assert from "node:assert/strict";
import { test } from "node:test";

import { slideInto } from "./sidebar-nav";

test("a sub-menu slides in from the right and going back from the left, in a new layout too", () => {
  assert.equal(slideInto("main"), 0);
  assert.equal(slideInto("extensions"), 20);
  // The same menu drawn again, as another layout does, stays still.
  assert.equal(slideInto("extensions"), 0);
  assert.equal(slideInto("main"), -20);
  assert.equal(slideInto("settings"), 20);
});
