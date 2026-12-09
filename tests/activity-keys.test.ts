import { test } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";

// An Activity sentence written by hand reads English in every language: new entries pass activityText().
const HAND_WRITTEN_ACTIVITY = 150;

function calls(source: string): string[] {
  const out: string[] = [];
  for (let i = source.indexOf("recordActivity("); i >= 0;) {
    let depth = 0;
    let j = i + "recordActivity".length;
    for (; j < source.length; j++) {
      if (source[j] === "(") depth++;
      else if (source[j] === ")" && --depth === 0) break;
    }
    out.push(source.slice(i, j + 1));
    i = source.indexOf("recordActivity(", j);
  }
  return out;
}

test("hand-written Activity sentences only go down", () => {
  let count = 0;
  for (const file of globSync(["lib/**/*.ts", "app/**/*.{ts,tsx}"])) {
    if (/\.test\.tsx?$|test-helpers/.test(file)) continue;
    const source = readFileSync(file, "utf8");
    for (const call of calls(source))
      if (!/activityText\(|\btext\b/.test(call.slice(15))) count++;
  }
  assert.ok(
    count <= HAND_WRITTEN_ACTIVITY,
    `${count - HAND_WRITTEN_ACTIVITY} new: pass activityText("key", params) to recordActivity`,
  );
  assert.equal(
    count,
    HAND_WRITTEN_ACTIVITY,
    `it went down: set HAND_WRITTEN_ACTIVITY to ${count}`,
  );
});
