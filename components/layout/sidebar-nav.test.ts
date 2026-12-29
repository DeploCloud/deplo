import assert from "node:assert/strict";
import { test } from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SectionTitle, slideInto } from "./sidebar-nav";

test("a sub-menu slides in from the right and going back from the left, in a new layout too", () => {
  assert.equal(slideInto("main"), 0);
  assert.equal(slideInto("extension"), 20);
  // The same menu drawn again, as another layout does, stays still.
  assert.equal(slideInto("extension"), 0);
  assert.equal(slideInto("main"), -20);
  assert.equal(slideInto("settings"), 20);
  // Hosting is a home of its own: its Settings are a step in, and back is a step out.
  assert.equal(slideInto("home"), -20);
  assert.equal(slideInto("settings"), 20);
});

test("in the rail a section title leaves a divider, not a gap", () => {
  const title = (hidden: boolean, first: boolean) => {
    const props = { hidden, first, children: "Build" };
    return renderToStaticMarkup(createElement(SectionTitle, props));
  };
  assert.match(title(true, false), /height:17px.*<hr[^>]*opacity:1/);
  assert.match(title(true, true), /height:0/);
  assert.doesNotMatch(title(true, true), /<hr/);
  assert.match(title(false, false), /height:auto.*<hr[^>]*opacity:0/);
});
