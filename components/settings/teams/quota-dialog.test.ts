import { test } from "node:test";
import assert from "node:assert/strict";

import { fromDraft, toDraft } from "./quota-dialog";

test("every field blank is no plan, not an empty one", () => {
  assert.equal(fromDraft(toDraft(null)), null);
  assert.equal(fromDraft({ ...toDraft(null), upgradeUrl: "  " }), null);
});

test("what is typed is stored in the API's units", () => {
  const q = fromDraft({ ...toDraft(null), cpuMillis: "0.5", memoryMb: "2" });
  assert.equal(q?.cpuMillis, 500);
  assert.equal(q?.memoryMb, 2048);
  assert.equal(q?.diskGb, null);
  assert.equal(fromDraft({ ...toDraft(null), maxApps: "0" })?.maxApps, 0);
});
