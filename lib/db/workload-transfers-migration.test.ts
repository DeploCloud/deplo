import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { makeEmptyTestPg } from "./test-harness";

const DIR = path.join(process.cwd(), "lib", "db", "migrations");

test("0349 marks from when each App and database's team is known", async () => {
  const pg = await makeEmptyTestPg();
  try {
    const apply = async (file: string) => {
      const sql = readFileSync(path.join(DIR, file), "utf8");
      for (const s of sql.split("--> statement-breakpoint"))
        if (s.trim()) await pg.exec(s);
    };
    const files = readdirSync(DIR)
      .filter((f) => /^\d{4}_.*\.sql$/.test(f))
      .sort();
    const at = files.findIndex((f) => f.endsWith("_workload_transfers.sql"));
    for (const f of files.slice(0, at)) await apply(f);
    // Only the two columns the migration reads matter here.
    await pg.exec(`
      do $$ declare c record; begin
        for c in select table_name t, column_name n from information_schema.columns
          where table_schema = 'public' and table_name in ('apps', 'databases')
            and is_nullable = 'NO' and column_name not in ('id', 'team_id')
        loop execute format('alter table %I alter column %I drop not null', c.t, c.n); end loop;
        for c in select conrelid::regclass::text t, conname n from pg_constraint
          where contype in ('f', 'c') and conrelid in ('apps'::regclass, 'databases'::regclass)
        loop execute format('alter table %s drop constraint %I', c.t, c.n); end loop;
      end $$;
      insert into apps (id, team_id) values ('prj_1', 'team_a');
      insert into databases (id, team_id) values ('db_1', 'team_a')`);
    await apply(files[at]!);
    const rows = await pg.query(
      `select kind k, workload_id w, from_team_id f, to_team_id t, at <= now() ok from workload_transfers order by k`,
    );
    assert.deepEqual(rows.rows, [
      { k: "app", w: "prj_1", f: "team_a", t: "team_a", ok: true },
      { k: "database", w: "db_1", f: "team_a", t: "team_a", ok: true },
    ]);
  } finally {
    await pg.close();
  }
});
