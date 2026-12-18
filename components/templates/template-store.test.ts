import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import type { StoreTemplate } from "./template-card";
import { TemplateShelf } from "./template-shelf";
import { categoryEntries, collectionPicks } from "./template-store";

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
        canDeploy: true,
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
