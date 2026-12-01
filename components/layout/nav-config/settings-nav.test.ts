import { test } from "node:test";
import assert from "node:assert/strict";

import { isNonTeamSettings } from "./active-route";
import { SETTINGS_NAV } from "./settings-nav";

test("only the Team section is about the active team", () => {
  for (const section of SETTINGS_NAV) {
    if (section.items.some((i) => i.back)) continue;
    for (const { href } of section.items) {
      assert.equal(isNonTeamSettings(href), section.title !== "Team", href);
    }
  }
});
