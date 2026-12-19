import { test } from "node:test";
import assert from "node:assert/strict";

import { templateSearchHref } from "./template-search";

test("Enter on a template's page opens the results page for the query", () => {
  assert.equal(templateSearchHref(null, "immich"), "/app-store?q=immich");
  assert.equal(templateSearchHref(null, "photo app"), "/app-store?q=photo+app");
});

test("the results keep the Overview place the search started from", () => {
  assert.equal(
    templateSearchHref(
      { projectId: "prc_1", environmentId: "environ_2" },
      "git",
    ),
    "/app-store?project=prc_1&env=environ_2&q=git",
  );
  assert.equal(
    templateSearchHref({ folderId: "fld_1" }, ""),
    "/app-store?folder=fld_1",
  );
});
