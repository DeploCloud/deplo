import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A width cap here wrapped every page's description onto a second line beside empty space.
test("a page description is never narrower than its page", () => {
  const src = readFileSync("components/shared/page-header.tsx", "utf8");
  assert.doesNotMatch(src, /\bmax-w-/);
});
