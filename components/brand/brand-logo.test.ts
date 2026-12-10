import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { PublicBrand } from "@/lib/branding/current";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { BrandLogo, BrandMark, PoweredBy } from "./brand-logo";
import { BrandProvider, DEFAULT_PUBLIC_BRAND } from "./brand-provider";
import { BrandLinks } from "./brand-links";
import {
  brandingChanges,
  type BrandingDraft,
} from "../settings/branding/branding-tab";

const draw = (node: ReactNode, over: Partial<PublicBrand> = {}) =>
  renderToStaticMarkup(
    withIntl(
      createElement(
        BrandProvider,
        { brand: { ...DEFAULT_PUBLIC_BRAND, ...over } },
        node,
      ),
    ),
  );

test("an instance without a brand shows Deplo, and no Powered by", () => {
  assert.match(draw(createElement(BrandLogo)), /aria-label="Deplo"/);
  assert.equal(draw(createElement(PoweredBy)), "");
  assert.equal(draw(createElement(BrandLinks)), "");
});

test("a name of its own replaces the wordmark and the mark, never with Deplo", () => {
  const logo = draw(createElement(BrandLogo), { name: "Acme Cloud" });
  assert.match(logo, />Acme Cloud</);
  assert.doesNotMatch(logo, /Deplo/);
  assert.match(draw(createElement(BrandMark), { name: "acme" }), />A</);
});

test("a dark logo shows only in the dark theme, the light one only in the light", () => {
  const html = draw(createElement(BrandLogo), {
    name: "Acme",
    logoLight: "/api/brand/logo-light?v=1",
    logoDark: "/api/brand/logo-dark?v=2",
  });
  assert.match(html, /logo-light\?v=1" alt="Acme"[^>]*dark:hidden/);
  assert.match(html, /logo-dark\?v=2" alt="Acme"[^>]*hidden dark:block/);
});

test("Powered by and the instance's own links show only when set", () => {
  assert.match(
    draw(createElement(PoweredBy), { showPoweredBy: true }),
    />Powered by Deplo</,
  );
  const links = draw(createElement(BrandLinks), {
    supportUrl: "https://help.acme.com/",
    termsUrl: "https://acme.com/terms",
  });
  assert.match(links, /href="https:\/\/help.acme.com\/"[^>]*>Support</);
  assert.match(links, />Terms</);
  assert.doesNotMatch(links, /Privacy/);
});

test("a save sends only what changed", () => {
  const saved: BrandingDraft = {
    name: "",
    logoLight: "/api/brand/logo-light?v=1",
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
  assert.deepEqual(
    brandingChanges(saved, { ...saved, name: "Acme", logoLight: null }),
    { name: "Acme", logoLight: null },
  );
});
