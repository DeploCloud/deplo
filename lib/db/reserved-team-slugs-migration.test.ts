import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { RESERVED_TEAM_SLUGS } from "../team-path";
import { makeEmptyTestPg } from "./test-harness";

const DIR = path.join(process.cwd(), "lib", "db", "migrations");

// Fails when a new route takes a name teams may already have: that route needs a rename of its own.
test("no team keeps an address that is a route, nor takes another team's", async () => {
  const pg = await makeEmptyTestPg();
  try {
    const files = readdirSync(DIR)
      .filter((f) => /^\d{4}_.*\.sql$/.test(f))
      .sort();
    const at = files.findIndex((f) => f.endsWith("_reserved_team_slugs.sql"));
    const apply = async (list: string[]) => {
      for (const f of list)
        for (const s of readFileSync(path.join(DIR, f), "utf8").split(
          "--> statement-breakpoint",
        ))
          if (s.trim()) await pg.exec(s);
    };
    await apply(files.slice(0, at));
    const slugs = [
      ...RESERVED_TEAM_SLUGS,
      "extensions-2",
      "extensions-3",
      "acme",
    ];
    for (const slug of slugs)
      await pg.query(
        `insert into teams (id, name, slug, plan, created_at) values ($1, $1, $1, 'free', now())`,
        [slug],
      );
    await apply(files.slice(at));
    const { rows } = await pg.query<{ id: string; slug: string }>(
      `select id, slug from teams`,
    );
    const now = new Map(rows.map((r) => [r.id, r.slug]));
    for (const slug of RESERVED_TEAM_SLUGS)
      assert.ok(!RESERVED_TEAM_SLUGS.has(now.get(slug)!), `"${slug}" is stuck`);
    assert.equal(now.get("app-store"), "app-store-2");
    assert.equal(now.get("extensions"), "extensions-4");
    assert.equal(now.get("extensions-2"), "extensions-2");
    assert.equal(now.get("acme"), "acme");
  } finally {
    await pg.close();
  }
});
