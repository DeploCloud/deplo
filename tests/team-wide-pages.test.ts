import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;

const files = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test."))
    .map((f) => join(dir, f));

/** Reads that throw for a member whose role reaches part of the team, and what only wraps one. */
function teamWideReads(): string[] {
  const names = ["listServers", "getPrimaryServer"];
  for (const file of files(join(ROOT, "lib/data"))) {
    let current = "";
    for (const line of readFileSync(file, "utf8").split("\n")) {
      current =
        /^export (?:async function|const) (\w+)/.exec(line)?.[1] ?? current;
      if (line.includes("await requireTeamWide(")) names.push(current);
    }
  }
  return names;
}

// No database is in reach of such a member: its pages answer 404 first.
const UNREACHABLE = "storage/databases/[id]/";

test("a page with team-wide reads has an answer for a limited role", () => {
  const reads = teamWideReads();
  assert.ok(reads.includes("listRegistries") && reads.length > 20);
  const call = new RegExp(`\\b(${reads.join("|")})\\((?!.*\\.catch\\()`);
  const app = join(ROOT, "app");
  const guarded = (file: string): boolean => {
    for (let dir = dirname(file); dir.length > app.length; dir = dirname(dir))
      for (const f of [file, join(dir, "layout.tsx")])
        if (
          existsSync(f) &&
          readFileSync(f, "utf8").includes("reachesWholeTeam")
        )
          return true;
    return false;
  };
  const broken = files(app).filter(
    (f) =>
      /(page|layout)\.tsx$/.test(f) &&
      !f.includes(UNREACHABLE) &&
      call.test(readFileSync(f, "utf8")) &&
      !guarded(f),
  );
  assert.deepEqual(
    broken.map((f) => f.slice(app.length)),
    [],
  );
});
