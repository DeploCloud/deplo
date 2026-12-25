import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { makeEmptyTestPg } from "./test-harness";

const DIR = path.join(process.cwd(), "lib", "db", "migrations");

test("0341 carries the marks over, and an address given twice stays with who had it first", async () => {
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
    const at = files.findIndex((f) => f.endsWith("_ip_ports_left.sql"));
    for (const f of files.slice(0, at)) await apply(f);
    await pg.exec(`
      insert into ip_assignments (id, server_id, address, team_id, team_name, assigned_by, assigned_at, released_at, ports_left_on) values
        ('ipa_marked', 'srv_1', '203.0.113.40', 'team_a', 'A', 's', '2026-12-01', '2026-12-02', '{"apps": ["prj_1", "prj_2"], "databases": ["db_1"]}'),
        ('ipa_clean', 'srv_1', '203.0.113.41', 'team_a', 'A', 's', '2026-12-01', '2026-12-02', null),
        ('ipa_first', 'srv_1', '203.0.113.42', 'team_a', 'A', 's', '2026-12-01', null, null),
        ('ipa_second', 'srv_1', '203.0.113.42', 'team_b', 'B', 's', '2026-12-02', null, null),
        ('ipa_elsewhere', 'srv_2', '203.0.113.42', 'team_b', 'B', 's', '2026-12-02', null, null)`);
    await apply(files[at]!);
    const marks = await pg.query(
      `select assignment_id a, kind k, workload_id w from ip_ports_left order by k, w`,
    );
    assert.deepEqual(marks.rows, [
      { a: "ipa_marked", k: "app", w: "prj_1" },
      { a: "ipa_marked", k: "app", w: "prj_2" },
      { a: "ipa_marked", k: "database", w: "db_1" },
    ]);
    const held = await pg.query(
      `select id from ip_assignments where released_at is null order by id`,
    );
    assert.deepEqual(held.rows, [{ id: "ipa_elsewhere" }, { id: "ipa_first" }]);
  } finally {
    await pg.close();
  }
});
