import { test } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";

// Left and right flip in a right-to-left language: new code says start and end.
const PHYSICAL_CLASSES = 482;

const PHYSICAL = /^-?(?:m[lr]|p[lr]|left|right)-|^text-(?:left|right)$/;

test("physical left/right classes only go down", () => {
  let count = 0;
  for (const file of globSync([
    "app/**/*.{ts,tsx}",
    "components/**/*.{ts,tsx}",
  ])) {
    if (/\.test\.tsx?$/.test(file)) continue;
    for (const token of readFileSync(file, "utf8").split(/[\s"'`{}()]+/))
      if (PHYSICAL.test(token.replace(/^.*:/, "").replace(/^!/, ""))) count++;
  }
  assert.ok(
    count <= PHYSICAL_CLASSES,
    `${count - PHYSICAL_CLASSES} new: use ms-/me-, ps-/pe-, start-/end-, text-start/text-end`,
  );
  assert.equal(
    count,
    PHYSICAL_CLASSES,
    `it went down: set PHYSICAL_CLASSES to ${count}`,
  );
});
