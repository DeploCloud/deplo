import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cardsSlide } from "./cards-slide";

const at = (key: string, depth: number, page = "/deplo") => ({
  page,
  key,
  depth,
});

test("arriving on a page or on another team only grows in", () => {
  assert.equal(cardsSlide(null, at("", 0)), "swap");
  assert.equal(cardsSlide(at("", 0, "/acme"), at("", 0)), "swap");
  assert.equal(cardsSlide(at("fld_a", 1, "/acme"), at("", 0)), "swap");
});

test("staying in the same place does not move", () => {
  assert.equal(cardsSlide(at("fld_a", 1), at("fld_a", 1)), undefined);
});

test("going deeper slides forward, coming back slides back", () => {
  assert.equal(cardsSlide(at("", 0), at("fld_a", 1)), "forward");
  assert.equal(cardsSlide(at("fld_b", 2), at("", 0)), "back");
  assert.equal(cardsSlide(at("fld_a", 1), at("prc_a", 1)), "forward");
});

test("every slide the components set has its CSS", () => {
  const css = readFileSync("app/motion.css", "utf8");
  for (const v of ["forward", "back", "swap", "leave-forward", "leave-back"])
    assert.ok(css.includes(`[data-cards="${v}"]`), v);
});
