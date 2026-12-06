import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cardsSlide, teamSwap } from "./cards-slide";

test("a first visit and a reload of the same place do not slide", () => {
  assert.equal(cardsSlide(null, { key: "fld_a", depth: 1 }), undefined);
  assert.equal(
    cardsSlide({ key: "fld_a", depth: 1 }, { key: "fld_a", depth: 1 }),
    undefined,
  );
});

test("going deeper slides forward, coming back slides back", () => {
  assert.equal(
    cardsSlide({ key: "", depth: 0 }, { key: "fld_a", depth: 1 }),
    "forward",
  );
  assert.equal(
    cardsSlide({ key: "fld_b", depth: 2 }, { key: "", depth: 0 }),
    "back",
  );
  assert.equal(
    cardsSlide({ key: "fld_a", depth: 1 }, { key: "prc_a", depth: 1 }),
    "forward",
  );
});

test("another team's cards grow in without a direction", () => {
  assert.equal(teamSwap("acme", "deplo"), "swap");
  assert.equal(teamSwap("deplo", "deplo"), undefined);
  assert.equal(teamSwap(null, "deplo"), undefined);
});

test("every slide the components set has its CSS", () => {
  const css = readFileSync("app/motion.css", "utf8");
  for (const v of ["forward", "back", "swap", "leave-forward", "leave-back"])
    assert.ok(css.includes(`[data-cards="${v}"]`), v);
});
