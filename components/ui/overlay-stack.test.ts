import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { isCovered, isNested, openOverlay } from "./overlay-stack";

describe("overlay stack", () => {
  test("a modal opened from a modal hides it, and closing it brings it back", () => {
    const closeParent = openOverlay("parent");
    assert.equal(isCovered("parent"), false);
    assert.equal(isNested("parent"), false);

    const closeChild = openOverlay("child");
    assert.equal(isCovered("parent"), true);
    assert.equal(isCovered("child"), false);
    assert.equal(isNested("child"), true, "one scrim, the parent's");

    closeChild();
    assert.equal(isCovered("parent"), false, "the parent is back");
    closeParent();
  });

  test("a parent that closes first leaves its child as the only modal", () => {
    const closeParent = openOverlay("parent");
    const closeChild = openOverlay("child");
    closeParent();
    assert.equal(isNested("child"), false, "the child brings its own scrim");
    assert.equal(isCovered("child"), false);
    closeChild();
    assert.equal(isCovered("child"), false);
  });
});
