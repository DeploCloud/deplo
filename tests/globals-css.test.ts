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

type Rgb = number[];
const hex = (h: string): Rgb =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const over = (top: Rgb, share: number, under: Rgb) =>
  top.map((c, i) => c * share + under[i] * (1 - share));
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) =>
    v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// WCAG AA: 4.5 for text, 3 for a focus ring.
for (const theme of [":root", ".dark"])
  test(`${theme} text and focus rings stand out enough to read`, () => {
    const block = (name: string) =>
      css.slice(css.indexOf(`\n${name} {`)).split("\n}")[0];
    const own = block(theme);
    const root = block(":root");
    const token = (name: string) => {
      const find = (s: string) =>
        s.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))?.[1];
      const value = find(own) ?? find(root);
      assert.ok(value, `--${name} is not a hex colour`);
      return hex(value);
    };
    const page = token("background");
    const field = over(token("input"), 0.5, page);
    const reads = (what: string, a: Rgb, b: Rgb, min: number) =>
      assert.ok(
        contrast(a, b) >= min,
        `${what}: ${contrast(a, b).toFixed(2)}, needs ${min}`,
      );
    for (const [where, ground] of Object.entries({
      page,
      field,
      card: token("card"),
      muted: token("muted"),
    }))
      reads(`muted text on ${where}`, token("muted-foreground"), ground, 4.5);
    for (const state of ["destructive", "success", "warning", "info"])
      reads(
        `${state} badge`,
        token(state),
        over(token(state), 0.15, page),
        4.5,
      );
    reads(
      "destructive button",
      token("destructive-foreground"),
      token("destructive-fill"),
      4.5,
    );
    reads("focus ring", token("ring"), page, 3);
    reads("focus ring on a field", token("ring"), field, 3);
  });
