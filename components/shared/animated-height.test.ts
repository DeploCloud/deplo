import { test } from "node:test";
import assert from "node:assert/strict";

import { laidOut } from "./animated-height";

// Migrations stays mounted while another tab shows: its zero height made it grow from nothing on return.
test("a box inside a hidden tab has no size to grow back from", () => {
  const el = (rects: number) => ({
    getClientRects: () => ({ length: rects }) as DOMRectList,
  });
  assert.equal(laidOut(el(0)), false);
  assert.equal(laidOut(el(1)), true, "an empty box on screen is still a size");
});
