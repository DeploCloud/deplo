import { test } from "node:test";
import assert from "node:assert/strict";
import { cardArrival, cardsDeparture, cardsSlide } from "./cards-slide";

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

test("forward cards come from the right, back ones from the left, a swap fades in place", () => {
  assert.ok(cardArrival("forward", 0).from.x > 0);
  assert.ok(cardArrival("back", 0).from.x < 0);
  assert.equal(cardArrival("swap", 0).from.x, 0);
  for (const slide of ["forward", "back", "swap"] as const)
    assert.ok(!("scale" in cardArrival(slide, 0).from), slide);
  for (const slide of ["forward", "back", "swap"] as const)
    assert.equal(cardArrival(slide, 3).from.opacity, 0, slide);
});

test("each card waits one 30ms beat more, up to the 9th", () => {
  const delay = (i: number) => cardArrival("forward", i).transition.delay;
  assert.equal(delay(0), 0);
  assert.equal(delay(3), 0.09);
  assert.equal(delay(8), 0.24);
  assert.equal(delay(40), 0.24);
});

test("the cards replacing a skeleton pick up where it was, whichever way it moved", () => {
  assert.equal(cardArrival("swap", 2, 100).transition.delay, -0.04);
  assert.equal(cardArrival("swap", 2).transition.delay, 0.06);
  assert.equal(cardArrival("forward", 2, 100).transition.delay, -0.04);
  assert.equal(cardArrival("back", 0, 50).transition.delay, -0.05);
});

test("a skeleton that already finished leaves its cards nothing to play", () => {
  const over = (slide: "swap" | "forward", skipMs: number) => {
    const { delay, duration } = cardArrival(slide, 8, skipMs).transition;
    return delay + duration <= 0;
  };
  assert.equal(over("swap", 740), true);
  assert.equal(over("swap", 700), false);
  assert.equal(over("forward", 560), true);
  assert.equal(over("forward", Infinity), true);
});

test("leaving cards head back the way you came", () => {
  assert.ok(cardsDeparture("forward").to.x < 0);
  assert.ok(cardsDeparture("back").to.x > 0);
  assert.equal(cardsDeparture("back").to.opacity, 0);
});
