import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { buildSchema, parse, validate } from "graphql";

const DOC = /\/\*\s*GraphQL\s*\*\/\s*`((?:[^`\\]|\\.)*)`/g;
// An untagged document is checked too: gqlAction(`mutation ...`) is most of the client.
const UNTAGGED =
  /`\s*((?:query|mutation|subscription)\b[^`{]*\{(?:[^`\\]|\\.)*)`/g;
const CONST =
  /const\s+([A-Z][A-Z0-9_]*)\s*=\s*(?:`((?:[^`\\]|\\.)*)`|"((?:[^"\\]|\\.)*)")/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      walk(p, out);
    } else if (p.endsWith(".ts") || p.endsWith(".tsx")) out.push(p);
  }
  return out;
}

test("every inline GraphQL document in the client is valid", () => {
  const schema = buildSchema(
    readFileSync("lib/graphql/schema.graphql", "utf8"),
  );
  const failures: string[] = [];
  let checked = 0;
  const files = [...walk("app"), ...walk("components"), ...walk("lib")].filter(
    (f) =>
      !f.endsWith(".test.ts") &&
      !f.endsWith(".test.tsx") &&
      !f.includes(join("lib", "mcp", "tools") + sep),
  );

  // A fragment imported from another file resolves by name, unless two files define it.
  const shared = new Map<string, string | null>();
  for (const file of files)
    for (const m of readFileSync(file, "utf8").matchAll(CONST))
      shared.set(m[1], shared.has(m[1]) ? null : (m[2] ?? m[3]));

  for (const file of files) {
    const src = readFileSync(file, "utf8");

    const fragments = new Map<string, string>();
    for (const m of src.matchAll(CONST)) fragments.set(m[1], m[2] ?? m[3]);

    const docs = new Set(
      [...src.matchAll(DOC), ...src.matchAll(UNTAGGED)].map((m) => m[1]),
    );
    for (let doc of docs) {
      for (let i = 0; i < 3 && doc.includes("${"); i++)
        doc = doc.replace(
          /\$\{([A-Z][A-Z0-9_]*)\}/g,
          (all, name: string) => fragments.get(name) ?? shared.get(name) ?? all,
        );
      if (doc.includes("${")) continue;
      checked++;
      try {
        for (const e of validate(schema, parse(doc)))
          failures.push(`${file}: ${e.message}`);
      } catch (e) {
        failures.push(`${file}: ${(e as Error).message}`);
      }
    }
  }

  assert.ok(checked > 650, `only ${checked} documents found - scan is broken`);
  assert.deepEqual(failures, [], `\n  ${failures.join("\n  ")}\n`);
});
