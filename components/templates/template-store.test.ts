import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import type { StoreTemplate } from "./store-template";
import { TemplateShelf } from "./template-shelf";
import {
  categoryEntries,
  collectionPicks,
  shelfPicks,
  spreadByCategory,
} from "./template-store";

const template = (
  slug: string,
  category = "tools",
  logo = false,
): StoreTemplate => ({
  slug,
  name: slug,
  shortDescription: "",
  logo: logo ? `/images/${slug}/logo.webp` : null,
  accent: null,
  variants: 1,
  category: { slug: category, name: category, icon: "wrench" },
  screenshot: null,
});
const bySlug = new Map(
  ["umami", "plane", "immich", "outline"].map((s) => [s, template(s)]),
);

test("a collection keeps its curated order and skips what the catalog lacks", () => {
  const picks = collectionPicks(
    { slugs: ["plane", "gone", "umami", "outline"] },
    bySlug,
  );
  assert.deepEqual(
    picks.map((t) => t.slug),
    ["plane", "umami", "outline"],
  );
});

test("See all on a shelf opens the collection instead of growing in place", () => {
  const html = renderToStaticMarkup(
    withIntl(
      createElement(TemplateShelf, {
        title: "Serving hot now",
        templates: [],
        placement: null,
        onSeeAll: () => {},
      }),
    ),
  );
  assert.match(html, />See all</);
  assert.ok(!html.includes("aria-expanded"), "See all no longer toggles");
  assert.ok(!html.includes("Show less"));
});

test("categories go biggest first, wearing curated logos before the rest", () => {
  const all = [
    template("a", "media", true),
    template("b", "media", true),
    template("c", "media"),
    template("d", "media", true),
    template("e", "media", true),
    template("z", "tools", true),
  ];
  const entries = categoryEntries(
    all,
    ["e", "z"],
    new Map(all.map((t) => [t.slug, t])),
  );
  assert.deepEqual(
    entries.map((e) => [e.slug, e.count]),
    [
      ["media", 5],
      ["tools", 1],
    ],
  );
  assert.deepEqual(
    entries[0]!.faces.map((t) => t.slug),
    ["e", "a", "b"],
  );
});

test("a curated list keeps its order but parts two neighbours of one category", () => {
  const list = [
    template("a", "ai"),
    template("b", "ai"),
    template("c", "ai"),
    template("d", "media"),
    template("e", "tools"),
    template("f", "ai"),
  ];
  assert.deepEqual(
    spreadByCategory(list).map((t) => t.slug),
    ["a", "d", "e", "b", "c", "f"],
  );
});

test("a template a shelf above shows moves to the end of the next one", () => {
  const all = new Map(
    ["a", "b", "c", "d", "e", "f"].map((s, i) => [s, template(s, String(i))]),
  );
  const shelves = shelfPicks(
    [{ slugs: ["a", "b", "c", "d"] }, { slugs: ["b", "e", "a", "f"] }],
    all,
  );
  assert.deepEqual(
    shelves.map(({ picks }) => picks.map((t) => t.slug)),
    [
      ["a", "b", "c", "d"],
      ["e", "f", "b", "a"],
    ],
  );
});
