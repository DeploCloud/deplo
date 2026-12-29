import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { writeProfileAtBoot } from "../data/hosting/profile";
import { __setTestDb, __resetTestDb } from "../db/client";
import { makeTestDb, truncateAll } from "../db/test-harness";
import { profileInstallation } from "./judge/installation";

let pg: PGlite;

before(async () => {
  const t = await makeTestDb();
  pg = t.pg;
  __setTestDb(t.db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("deplo.instance-profile")
  ];
  await truncateAll(pg);
});

const row = {
  origin: "profile",
  signedBy: "production" as string | null,
  manifest: { profile: "hosting" } as { profile?: string },
};

test("hosting: only the profile's extension, signed by a trusted key, passes", async () => {
  await writeProfileAtBoot("hosting");
  assert.equal(await profileInstallation(row), true);
  for (const over of [
    { origin: "upload" },
    { signedBy: "development" },
    { signedBy: "someone" },
    { signedBy: null },
    { manifest: {} },
    { manifest: { profile: "standard" } },
  ])
    assert.equal(
      await profileInstallation({ ...row, ...over }),
      false,
      JSON.stringify(over),
    );
});

test("standard: no installation passes, whatever its manifest names", async () => {
  await writeProfileAtBoot("standard");
  for (const profile of ["hosting", "standard", undefined])
    assert.equal(
      await profileInstallation({ ...row, manifest: { profile } }),
      false,
    );
});
