import { test } from "node:test";
import assert from "node:assert/strict";

import { fillHeight } from "./fill-height";

test("a box alone on the page reaches the foot of the screen", () => {
  assert.equal(
    fillHeight({ screen: 900, top: 200, below: 0, foot: 24 }),
    900 - 200 - 24,
  );
});

test("the frame it sits in keeps its own padding", () => {
  assert.equal(
    fillHeight({ screen: 900, top: 200, below: 24, foot: 24 }),
    900 - 200 - 48,
  );
});

test("a box with more page under it keeps its natural height", () => {
  assert.equal(fillHeight({ screen: 900, top: 200, below: 320, foot: 24 }), 0);
});

test("a box past the fold asks for nothing", () => {
  assert.equal(fillHeight({ screen: 900, top: 1400, below: 0, foot: 24 }), 0);
});
