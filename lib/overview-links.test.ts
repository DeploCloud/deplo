import { test } from "node:test";
import assert from "node:assert/strict";

import { newAppHref, overviewSearchHref, shownFolder } from "./overview-links";

test("a suggested repository opens the wizard with its integration, and only what is set", () => {
  assert.equal(
    newAppHref(null, {
      repo: "acme/shop",
      branch: "main",
      installation: "ghi_1",
      connection: undefined,
    }),
    "/new?repo=acme%2Fshop&branch=main&installation=ghi_1",
  );
  assert.equal(
    newAppHref({ folderId: "fld_1" }, { source: "upload" }),
    "/new?folder=fld_1&source=upload",
  );
});

test("what is shared without its folder shows at the top", () => {
  const inFolder = shownFolder([{ id: "fld_seen" }]);
  assert.equal(inFolder("fld_seen"), "fld_seen");
  assert.equal(inFolder("fld_private"), null);
  assert.equal(inFolder(undefined), null);
});

test("a search keeps the place it was started in", () => {
  const list = { needs: "security", view: "list" } as const;
  assert.equal(
    overviewSearchHref({ folderId: "fld_1" }, { query: " shop ", ...list }),
    "/?folder=fld_1&q=shop&needs=security&view=list",
  );
  assert.equal(
    overviewSearchHref(
      { projectId: "prc_1", environmentId: "environ_1" },
      { query: "", view: "grid" },
    ),
    "/?project=prc_1&env=environ_1",
  );
  assert.equal(overviewSearchHref({}, { query: "", view: "grid" }), "/");
});
