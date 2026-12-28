import { test } from "node:test";
import assert from "node:assert/strict";

import { isNonTeamSettings } from "./active-route";
import { SETTINGS_NAV } from "./settings-nav";

test("only the Team section is about the active team", () => {
  for (const section of SETTINGS_NAV) {
    if (section.backLink) continue;
    for (const { href } of section.items) {
      assert.equal(isNonTeamSettings(href), section.title !== "team", href);
    }
  }
});

test("Settings leads back to the team's Overview, never to the page before it", () => {
  const [back] = SETTINGS_NAV.find((s) => s.backLink)!.items;
  assert.equal(back.href, "/");
  assert.ok(!back.back);
});
