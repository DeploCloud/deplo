import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_DRAFT,
  SPOTS,
  SPOT_FIELDS,
  dotCenter,
  firstProblem,
  resetSpot,
  spotIsDefault,
} from "./spots";

const STAGE = { width: 1000, height: 600 };

test("a dot sits beside its target, a gap away, on the side asked", () => {
  const r = { left: 100, top: 40, right: 200, bottom: 60 };
  assert.deepEqual(dotCenter(r, "right", STAGE), { x: 220, y: 50 });
  assert.deepEqual(dotCenter(r, "left", STAGE), { x: 80, y: 50 });
  assert.deepEqual(dotCenter(r, "top", STAGE), { x: 150, y: 20 });
});

test("a dot never leaves the stage", () => {
  const r = { left: 960, top: 0, right: 995, bottom: 10 };
  const at = dotCenter(r, "right", STAGE);
  assert.equal(at.x, 1000 - 8 - 6);
  assert.equal(at.y, 14);
});

test("reset puts back only the spot's own fields", () => {
  const d = {
    ...DEFAULT_DRAFT,
    name: "Acme",
    icon: "data:x",
    supportUrl: "https://a.co",
  };
  const out = resetSpot(d, "tab");
  assert.equal(out.name, "");
  assert.equal(out.icon, null);
  assert.equal(out.supportUrl, "https://a.co");
  assert.ok(spotIsDefault(out, "tab"));
  assert.ok(!spotIsDefault(out, "links"));
});

test("every draft field has a spot, and every spot shows on some surface", () => {
  const covered = new Set(Object.values(SPOT_FIELDS).flat());
  assert.deepEqual([...covered].sort(), Object.keys(DEFAULT_DRAFT).sort());
  const shown = new Set(
    Object.values(SPOTS).flatMap((s) => s.map((x) => x.id)),
  );
  assert.deepEqual([...shown].sort(), Object.keys(SPOT_FIELDS).sort());
});

test("a field that will not save leads to its surface and spot", () => {
  assert.deepEqual(firstProblem({ senderAddress: {} }), {
    surface: "email",
    spot: "sender",
  });
  assert.deepEqual(firstProblem({ termsUrl: {} }), {
    surface: "panel",
    spot: "links",
  });
  assert.equal(firstProblem({}), null);
});
