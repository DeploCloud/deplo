import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(
  new URL("../app/globals.css", import.meta.url),
  "utf8",
);

test("touch screens cannot select text, but fields stay editable", () => {
  const touch = css.match(
    /@media \(hover: none\) and \(pointer: coarse\) \{([\s\S]*?)\n  \}/,
  )?.[1];
  assert.ok(touch, "the touch-only selection block is missing");
  assert.match(touch, /body \{[^}]*user-select: none;/);
  assert.match(touch, /body \{[^}]*-webkit-touch-callout: none;/);
  assert.match(touch, /input,\s*textarea,[^{]*\{[^}]*user-select: text;/);
});
