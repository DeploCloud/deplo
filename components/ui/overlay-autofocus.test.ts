import { test } from "node:test";
import assert from "node:assert/strict";

import { overlayAutoFocus } from "./overlay-autofocus";

const el = (name: string, attr?: string) => ({
  name,
  hasAttribute: (a: string) => a === attr,
  focus() {
    focused = name;
  },
});
let focused = "";

const open = (...tabbables: ReturnType<typeof el>[]) => {
  focused = "";
  let prevented = false;
  const content = {
    ...el("content"),
    querySelectorAll: () => tabbables,
  };
  overlayAutoFocus(
    {
      defaultPrevented: false,
      preventDefault: () => (prevented = true),
    } as unknown as Event,
    content as unknown as HTMLElement,
  );
  return prevented ? focused : "radix";
};

test("a dialog with nothing else to focus lands on itself, not on its close X", () => {
  assert.equal(open(el("close", "data-overlay-close")), "content");
});

test("the close X and a hint icon are passed over for the first real control", () => {
  assert.equal(
    open(
      el("hint", "data-hint-trigger"),
      el("name"),
      el("close", "data-overlay-close"),
    ),
    "name",
  );
  assert.equal(open(el("name"), el("close", "data-overlay-close")), "radix");
});
