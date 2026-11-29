import { test } from "node:test";
import assert from "node:assert/strict";

import { MAX_POINTS, mergeSamples, newestRows } from "./dashboard-parts";

test("kept and fresh samples merge oldest first, the fresh one winning an instant", () => {
  const kept = [
    { ts: 1, v: "kept" },
    { ts: 2, v: "kept" },
  ];
  const fresh = [
    { ts: 2, v: "fresh" },
    { ts: 3, v: "fresh" },
  ];
  assert.deepEqual(mergeSamples(kept, fresh), [
    { ts: 1, v: "kept" },
    { ts: 2, v: "fresh" },
    { ts: 3, v: "fresh" },
  ]);
});

test("a merge keeps only the newest MAX_POINTS samples", () => {
  const many = Array.from({ length: MAX_POINTS + 5 }, (_, i) => ({ ts: i }));
  const merged = mergeSamples([], many);
  assert.equal(merged.length, MAX_POINTS);
  assert.equal(merged[0].ts, 5);
});

test("a kept fleet row gives way to a fresher one, and outlives an older one", () => {
  const rows = newestRows([
    { serverId: "a", ts: 10, v: "kept" },
    { serverId: "b", ts: 50, v: "kept" },
    { serverId: "a", ts: 20, v: "fresh" },
    { serverId: "b", ts: 40, v: "fresh" },
  ]);
  assert.equal(rows.a.v, "fresh");
  assert.equal(rows.b.v, "kept");
});
