import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { GAP_MS } from "./chart-gaps";
import { spread, transferred } from "./window-stats";

describe("window stats", () => {
  const xs = [
    { ts: 1000, v: 10 },
    { ts: 2000, v: 40 },
    { ts: 3000, v: 40 },
    { ts: 4000, v: 30 },
  ];

  test("the peak is the first sample that reached it", () => {
    assert.deepEqual(
      spread(xs, (x) => x.v),
      { avg: 30, peak: 40, peakTs: 2000 },
    );
  });

  test("an empty window reads zero, never NaN", () => {
    assert.deepEqual(
      spread([], () => 1),
      { avg: 0, peak: 0, peakTs: 0 },
    );
    assert.equal(
      transferred([], () => 1),
      0,
    );
  });

  test("a total adds each rate over the second before it", () => {
    assert.equal(
      transferred(xs, (x) => x.v),
      110,
    );
  });

  test("a gap the chart hatches adds nothing", () => {
    const gapped = [
      { ts: 0, v: 100 },
      { ts: 1000, v: 100 },
      { ts: 1000 + GAP_MS + 1, v: 100 },
    ];
    assert.equal(
      transferred(gapped, (x) => x.v),
      100,
    );
  });
});
