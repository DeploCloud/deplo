import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type FC } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const ROOT = new URL("..", import.meta.url).pathname;
const ART = join(ROOT, "components/art");
// Wizard and hero drawings that change with a step: one component, several places.
const STEPPED = new Set(["ConnectArt", "MigrationArt", "SecurityArt"]);

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(dir, e.name))
      : /\.tsx$/.test(e.name)
        ? [join(dir, e.name)]
        : [],
  );

describe("empty state art", async () => {
  const mods = readdirSync(ART).filter((f) => f !== "kit.tsx");
  const arts = new Map<string, FC>();
  for (const f of mods)
    for (const [name, c] of Object.entries(await import(join(ART, f))))
      if (name.endsWith("Art") && typeof c === "function")
        arts.set(name, c as FC);
  const drawn = [...arts]
    .filter(([n]) => !STEPPED.has(n))
    .map(([n, C]) => [n, renderToStaticMarkup(createElement(C))]);

  test("no two drawings are the same picture", () => {
    const seen = new Map<string, string>();
    for (const [name, svg] of drawn) {
      const shape = svg.replace(
        / aria-label="[^"]*"| id="[^"]*"|url\(#[^)]*\)/g,
        "",
      );
      assert.equal(
        seen.get(shape),
        undefined,
        `${name} draws the same as ${seen.get(shape)}`,
      );
      seen.set(shape, name);
    }
  });

  test("a drawing is an outline: nothing is filled", () => {
    for (const [name, svg] of drawn) {
      const visible = svg.replace(/<mask[\s\S]*?<\/mask>/g, "");
      assert.doesNotMatch(visible, /fill="(?!none)/, name);
    }
  });

  test("every drawing appears in exactly one place", () => {
    const src = files(join(ROOT, "app"))
      .concat(files(join(ROOT, "components")))
      .filter((f) => !f.startsWith(ART))
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    for (const name of arts.keys()) {
      const uses = src.match(new RegExp(`<${name}\\b`, "g"))?.length ?? 0;
      if (STEPPED.has(name)) assert.ok(uses > 0, `${name} is never shown`);
      else assert.equal(uses, 1, `${name} is shown in ${uses} places`);
    }
  });
});
