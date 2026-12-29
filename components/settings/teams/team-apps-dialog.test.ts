import { test } from "node:test";
import assert from "node:assert/strict";

import { appAddress } from "./team-apps-dialog";

test("an App is told apart by its domain, or its slug without one", () => {
  assert.equal(
    appAddress({ productionUrl: "https://web.acme.com", slug: "web" }),
    "web.acme.com",
  );
  assert.equal(appAddress({ productionUrl: null, slug: "web-2" }), "web-2");
});
