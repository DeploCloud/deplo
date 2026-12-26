import test from "node:test";
import assert from "node:assert/strict";
import {
  nextMode,
  parseMode,
  resizeStep,
  scrollFadeMask,
  togglesSidebar,
} from "./sidebar-state";

test("past the floor the sidebar resizes", () => {
  assert.deepEqual(resizeStep(320), { mode: "expanded", width: 320, peek: 0 });
  assert.equal(resizeStep(900).width, 420);
});

test("under the floor it follows the pointer instead of shrinking", () => {
  assert.deepEqual(resizeStep(200), { mode: "expanded", width: 240, peek: 40 });
});

test("closer to the rail than the floor, the drag snaps into the rail", () => {
  assert.equal(resizeStep(148).mode, "expanded");
  assert.equal(resizeStep(147).mode, "rail");
  assert.deepEqual(resizeStep(-50), { mode: "rail", width: 240, peek: 0 });
});

test("a stored mode is read back, the old hidden sidebar becomes the rail", () => {
  assert.equal(parseMode("rail"), "rail");
  assert.equal(parseMode("hidden"), "rail");
  assert.equal(parseMode("1"), "rail");
  assert.equal(parseMode("0"), "expanded");
  assert.equal(parseMode(null), "expanded");
});

test("the toggle swaps expanded and the rail", () => {
  assert.equal(nextMode("expanded"), "rail");
  assert.equal(nextMode("rail"), "expanded");
});

test("only an edge with more menu behind it fades", () => {
  assert.equal(scrollFadeMask(0, 400, 400), undefined);
  assert.match(
    scrollFadeMask(0, 300, 400)!,
    /#000 0px, #000 calc\(100% - 1.5rem\)/,
  );
  assert.match(
    scrollFadeMask(100, 300, 400)!,
    /#000 1.5rem, #000 calc\(100% - 0px\)/,
  );
  assert.match(
    scrollFadeMask(50, 300, 400)!,
    /#000 1.5rem, #000 calc\(100% - 1.5rem\)/,
  );
});

test('"[" typed in a code editor stays a character, and Cmd+[ stays Back', () => {
  const inside = (hit: boolean) =>
    ({
      closest: (selector: string) =>
        hit && selector.includes("contenteditable") ? {} : null,
    }) as unknown as EventTarget;
  const press = {
    key: "[",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    target: inside(false),
  };
  assert.equal(togglesSidebar(press), true);
  assert.equal(togglesSidebar({ ...press, target: inside(true) }), false);
  assert.equal(togglesSidebar({ ...press, metaKey: true }), false);
  assert.equal(togglesSidebar({ ...press, ctrlKey: true }), false);
  const altGr = { ...press, ctrlKey: true, altKey: true };
  assert.equal(togglesSidebar(altGr), true, "AltGr types it on many layouts");
});
