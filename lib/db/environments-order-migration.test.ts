import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { makeEmptyTestPg } from "./test-harness";

const MIG_DIR = path.join(process.cwd(), "lib", "db", "migrations");
const REORDER = "0319_environments_production_first.sql";

let pg: PGlite;

async function applyFile(file: string): Promise<void> {
  const sql = readFileSync(path.join(MIG_DIR, file), "utf8");
  for (const chunk of sql.split("--> statement-breakpoint")) {
    const s = chunk.trim();
    if (s) await pg.exec(s);
  }
}

async function seed(project: string, envs: [string, number][]) {
  await pg.query(
    `insert into projects (id, team_id, name, slug, created_at, updated_at)
     values ($1, 'team_a', $1, $1, now(), now())`,
    [project],
  );
  for (const [kind, position] of envs)
    await pg.query(
      `insert into environments (id, project_id, name, slug, kind, position, created_at, updated_at)
       values ($1 || '_' || $2, $1, $2, $2, $3, $4, now(), now())`,
      [project, kind === "custom" ? `qa${position}` : kind, kind, position],
    );
}

before(async () => {
  pg = await makeEmptyTestPg();
  const files = readdirSync(MIG_DIR)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();
  for (const f of files) {
    if (f === REORDER) break;
    await applyFile(f);
  }
  await pg.exec(`insert into teams (id, name, slug, plan, created_at)
                 values ('team_a', 'A', 'a', 'free', now());`);
  await seed("prc_seeded", [
    ["development", 0],
    ["preview", 1],
    ["production", 2],
    ["custom", 3],
  ]);
  await seed("prc_trimmed", [
    ["preview", 1],
    ["production", 2],
  ]);
  await applyFile(REORDER);
});

after(async () => {
  await pg.close();
});

async function order(project: string): Promise<string[]> {
  const rows = await pg.query<{ slug: string }>(
    "select slug from environments where project_id = $1 order by position",
    [project],
  );
  return rows.rows.map((r) => r.slug);
}

test("0319: a project in the seeded order lists Production first", async () => {
  assert.deepEqual(await order("prc_seeded"), [
    "production",
    "preview",
    "development",
    "qa3",
  ]);
});

test("0319: a project without the seeded order is left alone", async () => {
  assert.deepEqual(await order("prc_trimmed"), ["preview", "production"]);
});
