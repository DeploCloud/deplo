import { test } from "node:test";
import assert from "node:assert/strict";
import {
  overviewShapeKey,
  readOverviewShape,
  rememberOverviewShape,
} from "./overview-shape";

const shape = (containers: number, apps: number, recent: number) => ({
  containers,
  apps,
  recent,
});

test("each place of the Overview has its own key", () => {
  assert.equal(overviewShapeKey({ team: "acme" }), "acme/");
  assert.equal(
    overviewShapeKey({ team: "acme", folder: "fld_a" }),
    "acme/fld_a",
  );
  assert.equal(
    overviewShapeKey({ team: "acme", project: "prc_a", env: "environ_b" }),
    "acme/prc_a+environ_b",
  );
  assert.equal(
    overviewShapeKey({ team: "acme", folder: "fld_a", flat: true }),
    "acme/?",
  );
});

test("a typed URL cannot break the cookie apart", () => {
  const key = overviewShapeKey({ team: "acme", folder: "x~y:1.2.3; a=b" });
  const cookie = rememberOverviewShape("", key, shape(1, 2, 3));
  assert.doesNotMatch(cookie, /[;~ =]/);
  assert.deepEqual(readOverviewShape(cookie, key), shape(1, 2, 3));
});

test("what was remembered reads back, and a place never seen reads nothing", () => {
  let cookie = rememberOverviewShape("", "acme/", shape(3, 1, 6));
  cookie = rememberOverviewShape(cookie, "acme/fld_a", shape(0, 2, 6));
  assert.deepEqual(readOverviewShape(cookie, "acme/"), shape(3, 1, 6));
  assert.deepEqual(readOverviewShape(cookie, "acme/fld_a"), shape(0, 2, 6));
  assert.equal(readOverviewShape(cookie, "other/"), null);
  assert.equal(readOverviewShape("", "acme/"), null);
});

test("remembering a place again replaces it and keeps only the last 12", () => {
  let cookie = "";
  for (let i = 0; i < 20; i++)
    cookie = rememberOverviewShape(cookie, `acme/fld_${i}`, shape(i, i, 1));
  cookie = rememberOverviewShape(cookie, "acme/fld_19", shape(0, 5, 2));
  assert.equal(cookie.split("~").length, 12);
  assert.deepEqual(readOverviewShape(cookie, "acme/fld_19"), shape(0, 5, 2));
  assert.equal(readOverviewShape(cookie, "acme/fld_0"), null);
});

test("a broken or huge entry never draws a wall of cards", () => {
  assert.equal(readOverviewShape("acme/:1.x.3", "acme/"), null);
  assert.equal(readOverviewShape("acme/:1.2", "acme/"), null);
  assert.equal(readOverviewShape("acme/:-1.2.3", "acme/"), null);
  assert.deepEqual(
    readOverviewShape("acme/:500.900.40", "acme/"),
    shape(30, 30, 6),
  );
});
