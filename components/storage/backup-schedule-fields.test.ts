import { test } from "node:test";
import assert from "node:assert/strict";

import { parseRetention } from "./backup-schedule-fields";

test("an empty or unreadable box keeps the count it had", () => {
  assert.equal(parseRetention(""), null);
  assert.equal(parseRetention("  "), null);
  assert.equal(parseRetention("abc"), null);
});

test("a typed count is a whole number between 1 and 365", () => {
  assert.equal(parseRetention("14"), 14);
  assert.equal(parseRetention("2.6"), 3);
  assert.equal(parseRetention("0"), 1);
  assert.equal(parseRetention("-5"), 1);
  assert.equal(parseRetention("1000"), 365);
});
