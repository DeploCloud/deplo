import { test } from "node:test";
import assert from "node:assert/strict";

import { failureOf } from "./upload-client";

test("a failed install check keeps its name and message", () => {
  assert.deepEqual(
    failureOf(422, { check: "paths", message: '"../x" is outside' }),
    { check: "paths", conflict: false, message: '"../x" is outside' },
  );
  assert.deepEqual(failureOf(413, { check: "size", message: "too big" }), {
    check: "size",
    conflict: false,
    message: "too big",
  });
});

test("an extension already installed is a conflict", () => {
  assert.equal(
    failureOf(409, { check: "manifest", message: "x" }).conflict,
    true,
  );
});

test("any other refusal carries its error, or a generic one", () => {
  assert.deepEqual(failureOf(403, { error: "Forbidden" }), {
    check: null,
    conflict: false,
    message: "Forbidden",
  });
  assert.equal(failureOf(400, null).message, "Upload failed");
  assert.equal(failureOf(422, { check: "bogus" }).check, null);
});
