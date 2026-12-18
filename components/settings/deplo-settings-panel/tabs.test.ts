import { test } from "node:test";
import assert from "node:assert/strict";

import { aboutOpen, tabOf } from "./tabs";

test("every tab opens by name, anything else lands on Updates", () => {
  assert.equal(tabOf("migrations"), "migrations");
  assert.equal(tabOf("general"), "general");
  assert.equal(tabOf("branding"), "branding");
  assert.equal(tabOf(null), "updates");
  assert.equal(tabOf("nope"), "updates");
});

test("the tabs that moved keep their old links working", () => {
  assert.equal(tabOf("experiments"), "general");
  assert.equal(tabOf("advanced"), "general");
  assert.equal(tabOf("about"), "general");
  assert.equal(aboutOpen(new URLSearchParams("tab=about")), true);
  assert.equal(aboutOpen(new URLSearchParams("view=about")), true);
  assert.equal(aboutOpen(new URLSearchParams("tab=updates&view=log")), false);
});

test("Extensions opens only while experimental features are on", () => {
  assert.equal(tabOf("extensions", { extensions: true }), "extensions");
  assert.equal(tabOf("extensions", { extensions: false }), "updates");
  assert.equal(tabOf("extensions"), "updates");
});
