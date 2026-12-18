import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  demoFrame,
  firstHold,
  matchesQuery,
  placeTiles,
  rankMatches,
  scatter,
  shuffleConstellation,
} from "./constellation";

describe("template constellation", () => {
  it("places the top row above the bar and the bottom row below, centred", () => {
    const spots = placeTiles(4, 5);
    assert.equal(spots.length, 9);
    assert.ok(spots.slice(0, 4).every((s) => s.top && s.y < 0.5));
    assert.ok(spots.slice(4).every((s) => !s.top && s.y > 0.5));
    // Both rows arch the same way, like a banner: the middle sits higher than the ends.
    assert.ok(spots[0].y > spots[1].y && spots[4].y > spots[6].y);
    assert.equal(spots[0].y, spots[3].y);
    assert.equal(spots[4].y, spots[8].y);
    const xs = spots.slice(4).map((s) => s.x);
    assert.equal(xs[2], 0.5);
    assert.ok(Math.abs(xs[0] - (1 - xs[4])) < 1e-9);
  });

  it("keeps a single tile in the middle", () => {
    assert.deepEqual(placeTiles(1, 0), [{ x: 0.5, y: 0.13, top: true }]);
  });

  it("scatters the same stars every time, none over the bar", () => {
    const spots = placeTiles(4, 5);
    const stars = scatter(50, spots);
    assert.deepEqual(stars, scatter(50, spots));
    assert.ok(stars.length > 20);
    for (const s of stars)
      assert.ok(
        Math.abs(s.x - 0.5) * 1120 >= 310 || Math.abs(s.y - 0.5) * 440 >= 64,
      );
    assert.deepEqual(scatter(0, spots), []);
  });

  it("shuffles the tiles across both rows and the backdrop, keeping every slug", () => {
    const c = {
      top: ["a", "b", "c", "d"],
      bottom: ["e", "f", "g", "h", "i"],
      searches: ["git"],
      backdrop: ["p", "q", "r", "s", "t", "u"],
    };
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const out = shuffleConstellation(c, rnd);
    assert.equal(out.top.length, 4);
    assert.equal(out.bottom.length, 5);
    assert.deepEqual([...out.top, ...out.bottom].sort(), [
      ...c.top,
      ...c.bottom,
    ]);
    assert.deepEqual([...out.backdrop].sort(), c.backdrop);
    assert.deepEqual(out.searches, c.searches);
    assert.notDeepEqual([...out.top, ...out.bottom], [...c.top, ...c.bottom]);
    assert.notDeepEqual(out.backdrop, c.backdrop);
    assert.deepEqual(c.top, ["a", "b", "c", "d"]);
  });

  it("types a search, holds it, erases it and moves on", () => {
    const searches = ["git", "wordpress"];
    assert.deepEqual(demoFrame(searches, 0), {
      index: 0,
      text: "",
      holding: false,
    });
    assert.deepEqual(demoFrame(searches, 140), {
      index: 0,
      text: "gi",
      holding: false,
    });
    assert.deepEqual(demoFrame(searches, firstHold(searches)), {
      index: 0,
      text: "git",
      holding: true,
    });
    assert.equal(demoFrame(searches, 210 + 2600 + 30).text, "gi");
    const second = 3 * 100 + 2600 + 400;
    assert.deepEqual(demoFrame(searches, second + 70), {
      index: 1,
      text: "w",
      holding: false,
    });
    const cycle = second + 9 * 100 + 2600 + 400;
    assert.deepEqual(
      demoFrame(searches, cycle + 140),
      demoFrame(searches, 140),
    );
    assert.deepEqual(demoFrame([], 500), {
      index: 0,
      text: "",
      holding: false,
    });
  });

  it("matches a name, a description or a category, ignoring case", () => {
    const t = {
      name: "Gitea",
      shortDescription: "Lightweight Git service",
      category: { name: "Development" },
    };
    assert.ok(matchesQuery(t, "GIT"));
    assert.ok(matchesQuery(t, " lightweight "));
    assert.ok(matchesQuery(t, "develop"));
    assert.ok(matchesQuery(t, ""));
    assert.ok(!matchesQuery(t, "photos"));
  });

  it("ranks the exact name first, then name starts, then words, then the rest", () => {
    const tpl = (name: string, shortDescription = "", category = "Other") => ({
      name,
      shortDescription,
      category: { name: category },
    });
    const items = [
      tpl("Forgejo", "Self-hosted Git forge"),
      tpl("Legit", "Budgets"),
      tpl("Gitea", "Lightweight Git service"),
      tpl("Git"),
      tpl("Awesome Git UI"),
      tpl("Ghost", "Blog", "Publishing"),
    ];
    assert.deepEqual(
      rankMatches(items, " GIT ").map((t) => t.name),
      ["Git", "Gitea", "Awesome Git UI", "Forgejo", "Legit"],
    );
    assert.deepEqual(rankMatches(items, ""), []);
    assert.deepEqual(rankMatches(items, "(git"), []);
    assert.deepEqual(
      rankMatches(items, "publishing").map((t) => t.name),
      ["Ghost"],
    );
  });
});
