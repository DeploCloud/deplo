import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";

import { ghostExit } from "./overlay-exit";

type Fake = Record<string, unknown> & {
  attrs: Record<string, string>;
  dataset: Record<string, string>;
  style: Record<string, string>;
};

function fakeNode(state: string, animation: { currentTime: number | null }) {
  const appended: Fake[] = [];
  const removed: Fake[] = [];
  const ghostAnimation = { currentTime: 0, finished: Promise.resolve() };
  const ghost: Fake = {
    attrs: { id: "radix-1" },
    dataset: { state },
    style: {},
    tagName: "DIV",
    removeAttribute(name: string) {
      delete this.attrs[name];
    },
    querySelectorAll: () => [],
    getAnimations: () => [ghostAnimation],
    remove() {
      removed.push(this);
    },
  };
  const node = {
    isConnected: true,
    dataset: { state },
    tagName: "DIV",
    scrollTop: 0,
    scrollLeft: 0,
    cloneNode: () => ghost,
    querySelectorAll: () => [],
    getAnimations: () => [animation],
  };
  (globalThis as { document?: unknown }).document = {
    body: { append: (el: Fake) => appended.push(el) },
  };
  return { node, ghost, ghostAnimation, appended, removed };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("overlay exit", () => {
  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
  });

  test("a modal unmounted while open plays its exit on a copy", async () => {
    const f = fakeNode("open", { currentTime: 90 });
    ghostExit(f.node as unknown as HTMLElement);
    f.node.isConnected = false;
    await settle();
    assert.deepEqual(f.appended, [f.ghost]);
    assert.equal(f.ghost.dataset.state, "closed");
    assert.equal(f.ghost.inert, true);
    assert.equal(f.ghost.style.pointerEvents, "none");
    assert.equal(f.ghost.attrs.id, undefined, "no id clashes with a new modal");
    assert.equal(
      f.ghostAnimation.currentTime,
      0,
      "the exit starts from the top",
    );
    assert.deepEqual(f.removed, [f.ghost], "gone once the exit finishes");
  });

  test("a modal unmounted mid-exit carries on where it was", async () => {
    const f = fakeNode("closed", { currentTime: 120 });
    ghostExit(f.node as unknown as HTMLElement);
    f.node.isConnected = false;
    await settle();
    assert.equal(f.ghostAnimation.currentTime, 120);
  });

  test("StrictMode's rehearsal unmount leaves no copy", async () => {
    const f = fakeNode("open", { currentTime: 0 });
    ghostExit(f.node as unknown as HTMLElement);
    await settle();
    assert.deepEqual(f.appended, []);
  });
});
