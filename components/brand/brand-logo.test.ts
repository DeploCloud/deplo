import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { PublicBrand } from "@/lib/branding/current";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { DocsLink } from "@/components/ui/docs-link";
import { BrandLogo, BrandMark, PoweredBy } from "./brand-logo";
import { BrandProvider, DEFAULT_PUBLIC_BRAND } from "./brand-provider";
import { BrandLinks } from "./brand-links";
import { PlatformIcon } from "./platform-icon";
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

test("Platform wears Deplo's mark until the instance has a brand of its own", () => {
  const icon = (over?: Partial<PublicBrand>) =>
    draw(createElement(PlatformIcon, { className: "size-4" }), over);
  assert.match(icon(), /viewBox="0 0 25 26"/);
  for (const over of [
    { whiteLabeled: true },
    { logoLight: "/l" },
    { logoDark: "/d" },
    { icon: "/i" },
  ])
    assert.match(icon(over), /lucide-layers/);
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

test("the docs switch hides every Learn more (DEP-302)", () => {
  const link = createElement(DocsLink, { topic: "docs.home" });
  assert.match(
    draw(link),
    /href="https:\/\/deplo.build\/docs[^"]*"[^>]*>Learn more</,
  );
  assert.equal(draw(link, { docsLinks: false }), "");
});
