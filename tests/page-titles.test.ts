import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

// A page outside the dashboard names itself in the tab, or it shows the root's "Overview - <brand>".
const NAMES_ITSELF =
  /export (async )?function generateMetadata|export const metadata/;
const REDIRECT_ONLY = new Set([join("app", "page.tsx")]);

function pages(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "(dashboard)" && name !== "(legacy)") pages(p, out);
    } else if (name === "page.tsx") out.push(p);
  }
  return out;
}

function titled(page: string): boolean {
  for (let d = dirname(page); d !== "app"; d = dirname(d))
    for (const f of ["page.tsx", "layout.tsx"]) {
      const p = join(d, f);
      if (existsSync(p) && NAMES_ITSELF.test(readFileSync(p, "utf8")))
        return true;
    }
  return false;
}

test("every sign-in, setup and other standalone page has a tab title of its own", () => {
  const untitled = pages("app").filter(
    (p) => !REDIRECT_ONLY.has(p) && !titled(p),
  );
  assert.deepEqual(untitled, []);
});
