import { test } from "node:test";
import assert from "node:assert/strict";

import { matchingVersions } from "./version-combobox";

const items = ["17.16", "16.4", "16", "1.27", "1.2.3", "9.6.16"].map((v) => ({
  value: v,
  label: v,
}));
const match = (typed: string) =>
  matchingVersions(items, typed).map((it) => it.value);

test("the version typed comes before the ones that only contain it", () => {
  assert.deepEqual(match("16"), ["16", "16.4", "17.16", "9.6.16"]);
});

test("a shorter version leads to its own releases first", () => {
  assert.deepEqual(match("1.2"), ["1.2.3", "1.27"]);
});

test("nothing typed keeps the list as it came", () => {
  assert.equal(match(" ").length, items.length);
  assert.equal(match("")[0], "17.16");
});
