import { test } from "node:test";
import assert from "node:assert/strict";

import { mergeOrder } from "./custom-order";

test("mergeOrder keeps valid requested ids in order, drops the rest", () => {
  assert.deepEqual(
    mergeOrder(["b", "a", "x", "a"], ["a", "b", "c"]),
    ["b", "a", "c"],
    "unknown + duplicate dropped, omitted 'c' appended last",
  );
});

test("mergeOrder appends omitted ids preserving their existing order", () => {
  assert.deepEqual(mergeOrder(["b", "a"], ["a", "b", "c", "d"]), [
    "b",
    "a",
    "c",
    "d",
  ]);
});

test("mergeOrder is total and self-healing for empty / fully-stale input", () => {
  assert.deepEqual(mergeOrder([], ["a", "b"]), ["a", "b"]);
  assert.deepEqual(mergeOrder(["gone", "stale"], ["a", "b"]), ["a", "b"]);
  assert.deepEqual(mergeOrder(["x"], []), []);
});
