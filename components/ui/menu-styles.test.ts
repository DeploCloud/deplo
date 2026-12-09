import { test } from "node:test";
import assert from "node:assert/strict";

import { MENU_CLOSING } from "./menu-styles";

test("a closing menu ignores the pointer, so an item cannot steal focus from a rename it opened", () => {
  assert.ok(
    MENU_CLOSING.split(" ").includes("data-[state=closed]:pointer-events-none"),
  );
});
