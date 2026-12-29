import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("CI runs every shard of the suite", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  const shards = [...ci.matchAll(/"(\d+)\/(\d+)"/g)].map((m) => m.slice(1, 3));
  assert.ok(shards.length > 0, "ci.yml names its shards");
  assert.deepEqual(
    shards,
    shards.map((_, i) => [String(i + 1), String(shards.length)]),
  );
});
