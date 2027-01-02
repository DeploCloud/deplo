import { test } from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { ExtensionPages } from "@/lib/data/extensions/pages";
import { ExtensionPagesProvider, useInstanceArea } from "./extension-pages";

const originPages: ExtensionPages = {
  installationId: "inst_1",
  slug: "origin",
  name: "Origin",
  iconUrl: null,
  profile: true,
  pages: [
    {
      path: "/",
      title: "Overview",
      href: "/extensions/origin",
      iconUrl: null,
    },
  ],
};

function read(
  pathname: string,
  {
    instancePages,
    teamHref,
  }: { instancePages: ExtensionPages[]; teamHref?: string | null },
) {
  let area!: ReturnType<typeof useInstanceArea>;
  function Probe() {
    area = useInstanceArea(pathname);
    return null;
  }
  renderToStaticMarkup(
    React.createElement(
      ({ children }: { children?: React.ReactNode }) =>
        ExtensionPagesProvider({ instancePages, teamHref, children }),
      null,
      React.createElement(Probe),
    ),
  );
  const hrefs = (s: typeof area.menu) =>
    s.flatMap((x) => x.items.map((i) => i.href));
  return {
    open: area.open,
    entries: area.entries.map((i) => i.href),
    menu: hrefs(area.menu),
    settings: hrefs(area.settings),
  };
}

test("Origin is a home beside the team, not a page of Settings, and holds the Teams page", () => {
  const at = read("/settings", { instancePages: [originPages] });
  assert.equal(at.open, false);
  assert.deepEqual(at.entries, ["/extensions/origin"]);
  assert.ok(!at.settings.includes("/extensions/origin"));
  assert.ok(!at.settings.includes("/settings/teams"));
  assert.deepEqual(at.menu, [
    "/extensions/origin",
    "/settings/teams",
    "/",
    "/settings",
  ]);
  assert.ok(read("/settings/teams", { instancePages: [originPages] }).open);
});

test("outside every team the menu names the team, and nobody without one is sent there", () => {
  const at = (teamHref: string | null) =>
    read("/extensions/origin", { instancePages: [originPages], teamHref });
  assert.ok(at(null).open);
  assert.deepEqual(at("/acme").menu, [
    "/extensions/origin",
    "/acme/settings/teams",
    "/acme",
    "/acme/settings",
  ]);
  assert.deepEqual(at(null).menu, ["/extensions/origin"]);
});

test("without the profile's extension Teams stays in Settings, and the area opens from there", () => {
  const other = { ...originPages, profile: false };
  for (const instancePages of [[], [other]]) {
    const at = read("/settings/teams", { instancePages });
    assert.equal(at.open, false);
    assert.ok(at.settings.includes("/settings/teams"));
    assert.ok(!at.menu.includes("/settings/teams"));
    assert.deepEqual(at.entries, []);
    assert.equal(
      at.settings.includes("/extensions/origin"),
      instancePages.length > 0,
    );
    assert.equal(at.menu[0], "/settings");
  }
});
