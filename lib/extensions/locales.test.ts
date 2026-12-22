import { test } from "node:test";
import assert from "node:assert/strict";

import type { Manifest } from "@deplocloud/sdk/manifest";

import { localizeDiff, localizeManifest, packageMessages } from "./locales";
import { diffManifests } from "./manifest-diff";

const manifest = {
  slug: "said",
  name: "Said",
  description: "Says things.",
  version: "1.0.0",
  permissions: [],
  user_permissions: [
    {
      name: "ext.said.talk",
      label: "Talk",
      reach: "team",
      defaults: { owner: true, member: false, viewer: false },
    },
  ],
  settings: { token: { type: "secret", label: "Token" } },
  webhooks: [{ id: "in", label: "Incoming" }],
  ui: { entry: "dist/index.mjs", pages: [{ path: "/", title: "Home" }] },
} as unknown as Manifest;

const files = (texts: Record<string, unknown>) =>
  new Map(
    Object.entries(texts).map(([lang, json]) => [
      `locales/${lang}.json`,
      new TextEncoder().encode(JSON.stringify(json)),
    ]),
  );

const messages = packageMessages(
  files({
    en: { name: "Said!", description: "In English." },
    it: {
      name: "Detto",
      "permissions.ext.said.talk": "Parlare",
      "settings.token.label": "Chiave",
      "pages./.title": "Casa",
    },
  }),
  "it",
);

test("the texts people read follow their language, then English, then the manifest", () => {
  const shown = localizeManifest(manifest, messages);
  assert.deepEqual(
    [
      shown.name,
      shown.description,
      shown.user_permissions?.[0].label,
      shown.settings?.token.label,
      shown.webhooks?.[0].label,
      shown.slug,
    ],
    ["Detto", "In English.", "Parlare", "Chiave", "Incoming", "said"],
  );
  assert.equal(
    localizeManifest(manifest, packageMessages(new Map(), "it")).name,
    "Said",
  );
});

test("a translation a version adds is not a change", () => {
  const next = {
    ...manifest,
    version: "1.1.0",
    ui: {
      ...manifest.ui!,
      pages: [...manifest.ui!.pages!, { path: "/x", title: "X" }],
    },
  };
  const diff = localizeDiff(
    diffManifests(manifest, next, null),
    {},
    { ...messages, "pages./x.title": "Ics" },
  );
  assert.deepEqual(diff.added.pages, [{ path: "/x", title: "Ics" }]);
  assert.deepEqual([diff.removed.pages, diff.changed], [[], []]);
});
