import { test } from "node:test";
import assert from "node:assert/strict";

import { withoutGoneValues } from "./filtering";
import type { EnvFacet, FilterableVar } from "./types";

const facet: EnvFacet<FilterableVar> = {
  id: "type",
  label: "Type",
  allLabel: "All",
  options: [{ value: "plain", label: "Plain" }],
  match: () => false,
};

test("a filter whose option left with its last row filters nothing", () => {
  const state = {
    q: "",
    sort: "key" as const,
    facets: { type: ["secret", "plain"], other: ["x"] },
  };
  assert.deepEqual(withoutGoneValues(state, [facet]).facets, {
    type: ["plain"],
    other: ["x"],
  });
});
