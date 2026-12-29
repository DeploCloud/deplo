import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";

const HANDLER =
  /^export (?:const|async function|function) (?:GET|POST|PUT|PATCH|DELETE)\b/gm;

test("a route that refuses another site does so in every handler", () => {
  const partial: string[] = [];
  let guarded = 0;
  for (const file of globSync("app/api/**/route.ts")) {
    const source = readFileSync(file, "utf8");
    const checks = source.match(/if \(isCrossSite\(request\)\)/g)?.length ?? 0;
    if (checks === 0) continue;
    guarded++;
    if (checks !== source.match(HANDLER)?.length) partial.push(file);
  }
  assert.ok(guarded >= 8, `only ${guarded} guarded routes found`);
  assert.deepEqual(partial, []);
});
