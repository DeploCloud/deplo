import { test } from "node:test";
import assert from "node:assert/strict";

import {
  apiTemplateVariantSchema,
  storefrontSchema,
  templatesResponseSchema,
} from "./schema";
import { LOCALES } from "@/lib/i18n/locales";
import { defaultStorefront } from "./storefront-default";

const DEFAULT_STOREFRONT = defaultStorefront("en");

const variant = {
  name: "Ghost",
  shortDescription: "A publishing platform for a professional blog.",
  category: {
    name: "CMS",
    icon: "newspaper",
    description: "Publish a site without writing the plumbing yourself.",
    slug: "cms",
  },
  developedBy: { label: "Ghost", url: "https://ghost.org" },
  links: { website: "https://ghost.org" },
  lastUpdate: "2026-09-01T00:00:00.000Z",
  createdAt: "2026-09-01T00:00:00.000Z",
  description: "A publishing platform for a professional blog.",
  slug: "default",
  logo: "/images/ghost/default/logo.webp",
  images: [],
  files: {
    config: "/files/ghost/default/template.toml",
    compose: "/files/ghost/default/docker-compose.yml",
  },
};

test("a catalog entry with no alerts still parses", () => {
  assert.deepEqual(apiTemplateVariantSchema.parse(variant).alerts, []);
});

test("an alert links over https or not at all", () => {
  const alert = { type: "warning", message: "Set a password on first boot." };
  assert.equal(
    apiTemplateVariantSchema.parse({ ...variant, alerts: [alert] }).alerts
      .length,
    1,
  );
  for (const link of ["http://ghost.org", "javascript:alert(1)"])
    assert.equal(
      apiTemplateVariantSchema.safeParse({
        ...variant,
        alerts: [{ ...alert, link }],
      }).success,
      false,
    );
});

test("catalog responses ignore new fields without changing known data", () => {
  const entry = {
    name: "Ghost",
    slug: "ghost",
    logo: null,
    variants: [variant],
  };
  const pagination = { page: 1, limit: 20, total: 1, totalPages: 1 };
  const response = { data: [entry], pagination };
  assert.deepEqual(
    templatesResponseSchema.parse({
      ...response,
      version: "new",
      pagination: { ...pagination, cursor: "next" },
      data: [
        {
          ...entry,
          featured: true,
          variants: [
            {
              ...variant,
              downloadCount: 15,
              category: { ...variant.category, color: "blue" },
              developedBy: { ...variant.developedBy, avatar: "new" },
              links: { ...variant.links, support: "https://example.com" },
              files: { ...variant.files, readme: "new" },
            },
          ],
        },
      ],
    }),
    templatesResponseSchema.parse(response),
  );
});

test("a catalog page keeps its readable templates when one is not", () => {
  const entry = {
    name: "Ghost",
    slug: "ghost",
    logo: null,
    variants: [variant],
  };
  const noDefault = {
    ...entry,
    slug: "ghost-lite",
    variants: [{ ...variant, slug: "lite" }],
  };
  const page = templatesResponseSchema.parse({
    data: [noDefault, entry],
    pagination: { page: 1, limit: 20, total: 2, totalPages: 1 },
  });
  assert.deepEqual(
    page.data.map(({ slug }) => slug),
    ["ghost"],
  );
});

test("a logo's accent is read when sound and dropped when not", () => {
  const accent = (value?: unknown) =>
    apiTemplateVariantSchema.parse(
      value === undefined ? variant : { ...variant, accent: value },
    ).accent;
  assert.deepEqual(accent({ hue: 212 }), { hue: 212 });
  assert.deepEqual(accent({ tone: "dark" }), { tone: "dark" });
  for (const unsound of [
    undefined,
    null,
    { hue: 400 },
    { tone: "red" },
    "blue",
  ])
    assert.equal(accent(unsound), null);
});

test("Deplo's own storefront passes the storefront schema in every language", () => {
  for (const locale of LOCALES) {
    const own = defaultStorefront(locale);
    assert.deepEqual(storefrontSchema.parse(own), own, locale);
  }
});

test("a story keeps its storefront picture, and one without drops out alone", () => {
  const story = (image?: string) =>
    storefrontSchema.parse({
      ...DEFAULT_STOREFRONT,
      stories: [{ slug: "immich", headline: "Photos", image, tone: "light" }],
    }).stories[0];
  assert.equal(
    story("/images/storefront/immich.webp")?.image,
    "/images/storefront/immich.webp",
  );
  for (const image of [
    undefined,
    "/images/immich/logo.webp",
    "https://example.com/x.webp",
  ]) {
    assert.equal(story(image), undefined, image);
  }
});

test("a storefront outside the API's limits is refused", () => {
  const five = Array.from({ length: 5 }, (_, i) => ({
    slug: `app-${i}`,
    headline: "Headline",
  }));
  assert.equal(
    storefrontSchema.safeParse({ ...DEFAULT_STOREFRONT, stories: five })
      .success,
    false,
  );
});
