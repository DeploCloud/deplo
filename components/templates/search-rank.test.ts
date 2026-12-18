import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { matchesQuery, rankMatches } from "./search-rank";

describe("template search", () => {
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
