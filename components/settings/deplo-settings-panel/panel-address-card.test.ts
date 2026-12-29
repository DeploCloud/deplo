import { test } from "node:test";
import assert from "node:assert/strict";

import { hostPart } from "./panel-address-card";

test("a pasted address with spaces around it is the same address", () => {
  for (const typed of [
    "deplo.acme.com",
    " deplo.acme.com ",
    "https://deplo.acme.com",
    " HTTP://deplo.acme.com\n",
  ])
    assert.equal(hostPart(typed), "deplo.acme.com");
  assert.equal(hostPart("  "), "");
});
