import { test } from "node:test";
import assert from "node:assert/strict";

import { pageOf } from "./paging";

test("a page is an offset and a clamped limit over the whole list", () => {
  const rows = [1, 2, 3, 4, 5];
  assert.deepEqual(pageOf(rows, {}), rows);
  assert.deepEqual(pageOf(rows, { limit: 2, offset: 1 }), [2, 3]);
  assert.deepEqual(pageOf(rows, { offset: 4 }), [5]);
  assert.deepEqual(pageOf(rows, { limit: 0 }), [1], "a limit is at least 1");
  assert.deepEqual(pageOf(rows, { offset: -3, limit: 1 }), [1]);
});
