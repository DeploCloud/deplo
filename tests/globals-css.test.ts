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

test("frosted menus fill and draw lines with the text colour, never a solid grey", () => {
  const glass = css.match(/\n\.glass \{([^}]*)\}/)?.[1];
  assert.ok(glass, "the .glass block is missing");
  for (const token of ["accent", "secondary", "muted", "border", "input"])
    assert.match(glass, new RegExp(`--${token}: `));
  assert.match(
    glass,
    /--accent: color-mix\(in oklab, var\(--foreground\) \d+%, transparent\)/,
  );
  for (const file of [
    "../components/ui/menu-styles.ts",
    "../components/command-palette/command-palette/palette-dialog.tsx",
  ])
    assert.match(
      readFileSync(new URL(file, import.meta.url), "utf8"),
      /"glass /,
      `${file} lost its glass surface`,
    );
});
