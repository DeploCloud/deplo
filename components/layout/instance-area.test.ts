import { test } from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { ExtensionPages } from "@/lib/data/extensions/pages";
import { ExtensionPagesProvider, useInstanceArea } from "./extension-pages";

const hosting: ExtensionPages = {
  installationId: "inst_1",
  slug: "hosting",
  name: "Hosting",
  iconUrl: null,
  profile: true,
  pages: [
    {
      path: "/",
      title: "Overview",
      href: "/extensions/hosting",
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

test("Hosting is a home beside the team, not a page of Settings, and holds the Teams page", () => {
  const at = read("/settings", { instancePages: [hosting] });
  assert.equal(at.open, false);
  assert.deepEqual(at.entries, ["/extensions/hosting"]);
  assert.ok(!at.settings.includes("/extensions/hosting"));
  assert.ok(!at.settings.includes("/settings/teams"));
  assert.deepEqual(at.menu, [
    "/extensions/hosting",
    "/settings/teams",
    "/",
    "/settings",
  ]);
  assert.ok(read("/settings/teams", { instancePages: [hosting] }).open);
});

test("outside every team the menu names the team, and nobody without one is sent there", () => {
  const at = (teamHref: string | null) =>
    read("/extensions/hosting", { instancePages: [hosting], teamHref });
  assert.ok(at(null).open);
  assert.deepEqual(at("/acme").menu, [
    "/extensions/hosting",
    "/acme/settings/teams",
    "/acme",
    "/acme/settings",
  ]);
  assert.deepEqual(at(null).menu, ["/extensions/hosting"]);
});

test("without the profile's extension Teams stays in Settings, and the area opens from there", () => {
  const other = { ...hosting, profile: false };
  for (const instancePages of [[], [other]]) {
    const at = read("/settings/teams", { instancePages });
    assert.equal(at.open, false);
    assert.ok(at.settings.includes("/settings/teams"));
    assert.ok(!at.menu.includes("/settings/teams"));
    assert.deepEqual(at.entries, []);
    assert.equal(
      at.settings.includes("/extensions/hosting"),
      instancePages.length > 0,
    );
    assert.equal(at.menu[0], "/settings");
  }
});
