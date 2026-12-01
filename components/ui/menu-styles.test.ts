import { test } from "node:test";
import assert from "node:assert/strict";

import { MENU_MOTION } from "./menu-styles";

test("a closing menu ignores the pointer, so an item cannot steal focus from a rename it opened", () => {
  assert.ok(
    MENU_MOTION.split(" ").includes("data-[state=closed]:pointer-events-none"),
  );
});
