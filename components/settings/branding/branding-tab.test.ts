import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { BrandingTab } from "./branding-tab";
import { DEFAULT_DRAFT } from "./editor/spots";

const draw = (over: Partial<typeof DEFAULT_DRAFT>) =>
  renderServerView(
    createElement(BrandingTab, { branding: { ...DEFAULT_DRAFT, ...over } }),
  );

test("the tab shows the brand on both themes and opens the editor", () => {
  const html = draw({ name: "Acme" });
  assert.equal(html.match(/>Acme</g)?.length, 2);
  assert.match(html, /class="force-light /);
  assert.match(html, /class="dark /);
  assert.match(html, /href="\/customer\/settings\/platform\/branding"/);
});

test("an uploaded logo shows in place of the name", () => {
  const html = draw({ name: "Acme", logoLight: "/api/brand/logo-light?v=1" });
  assert.doesNotMatch(html, />Acme</);
  assert.match(html, /src="\/api\/brand\/logo-light\?v=1"/);
});
