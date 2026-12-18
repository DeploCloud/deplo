import { test } from "node:test";
import assert from "node:assert/strict";

import { edgeFade, fadeMask } from "./scroll-fade";

const at = (scrollLeft: number) =>
  edgeFade({ scrollLeft, clientWidth: 390, scrollWidth: 1200 });

test("a row fades only towards what is still out of view", () => {
  assert.deepEqual(at(0), { left: 0, right: 56 });
  assert.deepEqual(at(400), { left: 56, right: 56 });
  assert.deepEqual(at(810), { left: 56, right: 0 });
});

test("the fade grows with the scroll instead of appearing at once", () => {
  assert.equal(at(20).left, 20);
  assert.equal(at(780).right, 30);
});

test("a row that fits has no mask", () => {
  const { left, right } = edgeFade({
    scrollLeft: 0,
    clientWidth: 390,
    scrollWidth: 390,
  });
  assert.deepEqual(fadeMask(left, right), {});
});
