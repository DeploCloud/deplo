import { test } from "node:test";
import assert from "node:assert/strict";

import { dragScroll } from "./drag-scroll";

function setup() {
  const row = {
    scrollLeft: 100,
    captured: -1,
    setPointerCapture(id: number) {
      this.captured = id;
    },
  };
  const h = dragScroll();
  const press = (x: number, pointerType = "mouse", button = 0) =>
    h.onPointerDown({
      pointerType,
      button,
      clientX: x,
      pointerId: 7,
      currentTarget: row,
    });
  const move = (x: number) =>
    h.onPointerMove({ clientX: x, currentTarget: row });
  const click = () => {
    let stopped = false;
    h.onClickCapture({
      preventDefault() {},
      stopPropagation() {
        stopped = true;
      },
    });
    return stopped ? "dropped" : "kept";
  };
  return { row, h, press, move, click };
}

test("dragging the mouse scrolls the row the other way", () => {
  const { row, h, press, move, click } = setup();
  press(300);
  move(240);
  assert.equal(row.scrollLeft, 160);
  assert.equal(row.captured, 7);
  h.onPointerUp();
  assert.equal(click(), "dropped");
  assert.equal(click(), "kept");
});

test("a press that barely moves is still a click", () => {
  const { row, h, press, move, click } = setup();
  press(300);
  move(302);
  h.onPointerUp();
  assert.equal(row.scrollLeft, 100);
  assert.equal(click(), "kept");
});

test("touch and the right button are left to the browser", () => {
  for (const [type, button] of [
    ["touch", 0],
    ["mouse", 2],
  ] as const) {
    const { row, press, move } = setup();
    press(300, type, button);
    move(200);
    assert.equal(row.scrollLeft, 100);
  }
});

test("a drag released off the row does not swallow the next click", () => {
  const { h, press, move, click } = setup();
  press(300);
  move(200);
  h.onPointerUp();
  press(50);
  h.onPointerUp();
  assert.equal(click(), "kept");
});

test("a drag says when it starts and how far it went, a click says nothing", () => {
  const calls: string[] = [];
  const row = { scrollLeft: 0, setPointerCapture() {} };
  const h = dragScroll({
    start: () => calls.push("start"),
    end: (dx) => calls.push(`end ${dx}`),
  });
  const press = (x: number) =>
    h.onPointerDown({
      pointerType: "mouse",
      button: 0,
      clientX: x,
      pointerId: 1,
      currentTarget: row,
    });
  press(300);
  h.onPointerMove({ clientX: 302, currentTarget: row });
  h.onPointerUp();
  assert.deepEqual(calls, []);
  press(300);
  h.onPointerMove({ clientX: 250, currentTarget: row });
  h.onPointerMove({ clientX: 180, currentTarget: row });
  h.onPointerUp();
  assert.deepEqual(calls, ["start", "end -120"]);
});
