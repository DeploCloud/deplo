import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { LOCALES } from "@/lib/i18n/locales";

const page = readFileSync("public/offline.html", "utf8");

// What the page says to a browser in `language`: its own script, run over a stand-in for its three texts.
function shown(language: string) {
  const script = page.match(/<script>([\s\S]*)<\/script>/)![1];
  const texts: Record<string, { textContent: string }> = {
    h1: { textContent: "You are offline" },
    p: { textContent: "" },
    button: { textContent: "" },
  };
  new Function("navigator", "document", script)(
    { language },
    { documentElement: {}, querySelector: (tag: string) => texts[tag] },
  );
  return texts.h1.textContent;
}

test("the offline page speaks every language and names no product", () => {
  assert.doesNotMatch(page, /deplo/i);
  assert.equal(new Set(LOCALES.map(shown)).size, LOCALES.length);
  assert.equal(shown("it-CH"), "Sei offline");
  assert.equal(shown("ja"), "You are offline");
});
