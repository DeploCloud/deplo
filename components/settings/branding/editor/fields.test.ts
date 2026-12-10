import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { brandingProblems } from "@/lib/branding/fields";
import type { BrandingDraft } from "../draft";
import { SpotFields } from "./fields";
import { DEFAULT_DRAFT, type SpotId } from "./spots";

const draw = (spot: SpotId, over: Partial<BrandingDraft> = {}) => {
  const value = { ...DEFAULT_DRAFT, ...over };
  return renderServerView(
    createElement(SpotFields, {
      spot,
      value,
      set: () => {},
      problems: brandingProblems(value),
    }),
  );
};

test("a pasted name longer than the limit stays whole, and the field says why it will not save", () => {
  const name = "Acme Cloud Hosting Services International Group";
  const html = draw("tab", { name });
  assert.match(html, new RegExp(`id="branding-name"[^>]*value="${name}"`));
  assert.match(html, /id="branding-name"[^>]*aria-invalid="true"/);
  assert.match(html, /The name can be at most 40 characters/);
  assert.doesNotMatch(html, /maxLength|maxlength/);
});

test("a link that is not one marks its own field, and only that one", () => {
  const html = draw("links", {
    supportUrl: "help.acme",
    termsUrl: "https://acme.com/terms",
  });
  assert.match(html, /id="branding-supportUrl"[^>]*aria-invalid="true"/);
  assert.doesNotMatch(html, /id="branding-termsUrl"[^>]*aria-invalid/);
  assert.match(html, /&quot;help.acme&quot; is not a link/);
});

test("an empty image slot previews what is used today instead of a blank tile", () => {
  assert.match(draw("logo"), /aria-label="Deplo"/);
  assert.match(draw("tab", { name: "Acme" }), />A</);
  const named = draw("logo", { name: "Acme" });
  assert.doesNotMatch(named, /aria-label="Deplo"/);
  assert.match(named, />Acme</);
});

test("the dark logo slot opens only with its switch, and is on when one is uploaded", () => {
  const off = draw("logo");
  assert.match(off, /aria-checked="false"[^>]*id="branding-dark-logo"/);
  const on = draw("logo", { logoDark: "/api/brand/logo-dark?v=1" });
  assert.match(on, /aria-checked="true"[^>]*id="branding-dark-logo"/);
  assert.match(on, /src="\/api\/brand\/logo-dark\?v=1"/);
});

test("Powered by says when it is waiting for a brand of the instance's own", () => {
  assert.match(draw("poweredBy"), /Shows once the brand has a name/);
  assert.doesNotMatch(draw("poweredBy", { name: "Acme" }), /Shows once/);
});
