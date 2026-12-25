import { test } from "node:test";
import assert from "node:assert/strict";

import { clampRatio } from "./cpu-share-card";

test("the CPU sharing ratio keeps one decimal and stays between 1 and 32", () => {
  assert.equal(clampRatio("2.5"), 2.5);
  assert.equal(clampRatio("2.54"), 2.5);
  assert.equal(clampRatio("0.2"), 1);
  assert.equal(clampRatio("99"), 32);
  assert.equal(clampRatio(""), 1);
});
