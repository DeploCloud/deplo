import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";

import { ghostExit } from "./overlay-exit";

type Fake = Record<string, unknown> & {
  attrs: Record<string, string>;
  dataset: Record<string, string>;
  style: Record<string, string>;
};

function fakeNode(state: string) {
  const appended: Fake[] = [];
  const removed: Fake[] = [];
  const played: Fake[] = [];
  const ghost: Fake = {
    attrs: { id: "radix-1" },
    dataset: { state },
    style: { opacity: "0.4" },
    tagName: "DIV",
    removeAttribute(name: string) {
      delete this.attrs[name];
    },
    querySelectorAll: () => [],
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
  };
  (globalThis as { document?: unknown }).document = {
    body: { append: (el: Fake) => appended.push(el) },
  };
  const play = (el: HTMLElement) => {
    played.push(el as unknown as Fake);
    return Promise.resolve();
  };
  return { node, ghost, appended, removed, played, play };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("overlay exit", () => {
  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
  });

  test("a modal unmounted while open plays its exit on a copy", async () => {
    const f = fakeNode("open");
    ghostExit(f.node as unknown as HTMLElement, f.play);
    f.node.isConnected = false;
    await settle();
    assert.deepEqual(f.appended, [f.ghost]);
    assert.deepEqual(f.played, [f.ghost]);
    assert.equal(f.ghost.dataset.state, "closed");
    assert.equal(f.ghost.inert, true);
    assert.equal(f.ghost.style.pointerEvents, "none");
    assert.equal(f.ghost.attrs.id, undefined, "no id clashes with a new modal");
    assert.deepEqual(f.removed, [f.ghost], "gone once the exit finishes");
  });

  test("a modal unmounted mid-exit carries on from where it was", async () => {
    const f = fakeNode("closed");
    ghostExit(f.node as unknown as HTMLElement, f.play);
    f.node.isConnected = false;
    await settle();
    assert.equal(f.ghost.style.opacity, "0.4", "the copy keeps the live style");
  });

  test("a copy whose exit is cut short still goes", async () => {
    const f = fakeNode("open");
    ghostExit(f.node as unknown as HTMLElement, () => Promise.reject());
    f.node.isConnected = false;
    await settle();
    assert.deepEqual(f.removed, [f.ghost]);
  });

  test("StrictMode's rehearsal unmount leaves no copy", async () => {
    const f = fakeNode("open");
    ghostExit(f.node as unknown as HTMLElement, f.play);
    await settle();
    assert.deepEqual(f.appended, []);
  });
});
