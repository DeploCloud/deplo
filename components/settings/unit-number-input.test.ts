import { test } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";

import { emptyNumber } from "./unit-number-input";

test("an emptied number field never saves as the smallest number", () => {
  assert.ok(emptyNumber(""));
  assert.ok(emptyNumber(" "));
  assert.equal(emptyNumber("0"), null);
  assert.equal(emptyNumber("30"), null);

  const saved = globSync("components/settings/**/*.tsx")
    .map((file) => [file, readFileSync(file, "utf8")] as const)
    .filter(([, s]) => /\bclampTo\(/.test(s) && /useSavedDraft\(/.test(s));
  assert.ok(saved.length >= 2);
  for (const [file, s] of saved) assert.match(s, /problem: emptyNumber/, file);
});
