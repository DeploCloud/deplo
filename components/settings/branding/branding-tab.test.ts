import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { BrandingTab, type BrandingDraft } from "./branding-tab";

const BLANK: BrandingDraft = {
  name: "",
  logoLight: null,
  logoDark: null,
  icon: null,
  supportUrl: "",
  privacyUrl: "",
  termsUrl: "",
  senderName: "",
  senderAddress: "",
  emailSignature: "",
  poweredBy: true,
  docsLinks: true,
};

const draw = (over: Partial<BrandingDraft>) =>
  renderServerView(
    createElement(BrandingTab, { branding: { ...BLANK, ...over } }),
  );

test("a pasted name longer than the limit stays whole, and the field says why it will not save", () => {
  const name = "Acme Cloud Hosting Services International Group";
  const html = draw({ name });
  assert.match(html, new RegExp(`id="branding-name"[^>]*value="${name}"`));
  assert.match(html, /id="branding-name"[^>]*aria-invalid="true"/);
  assert.match(html, /The name can be at most 40 characters/);
  assert.doesNotMatch(html, /maxLength|maxlength/);
});

test("a link that is not one marks its own field, and only that one", () => {
  const html = draw({
    supportUrl: "help.acme",
    termsUrl: "https://acme.com/terms",
  });
  assert.match(html, /id="branding-supportUrl"[^>]*aria-invalid="true"/);
  assert.doesNotMatch(html, /id="branding-termsUrl"[^>]*aria-invalid/);
  assert.match(html, /&quot;help.acme&quot; is not a link/);
});

test("an empty image slot previews what is used today instead of a blank tile", () => {
  const deplo = draw({});
  assert.equal(deplo.match(/aria-label="Deplo"/g)?.length, 2);
  assert.match(deplo, /<svg[^>]*text-white/);

  const named = draw({ name: "Acme" });
  assert.doesNotMatch(named, /aria-label="Deplo"/);
  assert.equal(named.match(/>Acme</g)?.length, 2);
  assert.match(named, />A</);

  const onlyLight = draw({ logoLight: "/api/brand/logo-light?v=1" });
  assert.equal(
    onlyLight.match(/src="\/api\/brand\/logo-light\?v=1"/g)?.length,
    2,
  );
});

test("only an uploaded image can be removed, and an empty sender shows the name it falls back to", () => {
  assert.doesNotMatch(draw({}), /aria-label="Remove"/);
  const html = draw({ name: "Acme", icon: "/api/brand/icon?v=1" });
  assert.equal(html.match(/aria-label="Remove"/g)?.length, 1);
  assert.match(html, /id="branding-senderName"[^>]*placeholder="Acme"/);
});
