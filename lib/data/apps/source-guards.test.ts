import { test } from "node:test";
import assert from "node:assert/strict";

import { assertComposeGiven } from "./source-guards";

test("assertComposeGiven: a Compose App needs a compose file", () => {
  assert.throws(() => assertComposeGiven("compose", undefined), /compose file/);
  assert.throws(() => assertComposeGiven("compose", "  "), /compose file/);
  assert.doesNotThrow(() => assertComposeGiven("compose", "services: {}"));
  assert.doesNotThrow(() => assertComposeGiven("github", null));
});
