import { test } from "node:test";
import assert from "node:assert/strict";

import { aboutOpen, tabOf } from "./tabs";

test("every tab opens by name, anything else lands on General", () => {
  assert.equal(tabOf("migrations"), "migrations");
  assert.equal(tabOf("updates"), "updates");
  assert.equal(tabOf(null), "general");
  assert.equal(tabOf("nope"), "general");
});

test("the tabs that moved keep their old links working", () => {
  assert.equal(tabOf("experiments"), "advanced");
  assert.equal(tabOf("about"), "general");
  assert.equal(aboutOpen(new URLSearchParams("tab=about")), true);
  assert.equal(aboutOpen(new URLSearchParams("view=about")), true);
  assert.equal(aboutOpen(new URLSearchParams("tab=updates&view=log")), false);
});
