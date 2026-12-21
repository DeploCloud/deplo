import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";

// An icon is a function: a Server Component cannot hand one to a "use client" one (React #441).

const parse = (file: string) =>
  ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );

const isClient = (sf: ts.SourceFile) =>
  sf.statements.some(
    (s) =>
      ts.isExpressionStatement(s) &&
      ts.isStringLiteral(s.expression) &&
      s.expression.text === "use client",
  );

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/")
    ? spec.slice(2)
    : spec.startsWith(".")
      ? join(dirname(from), spec)
      : null;
  if (!base) return null;
  const hit = [".tsx", ".ts", "/index.tsx", "/index.ts"]
    .map((ext) => base + ext)
    .find((p) => existsSync(p));
  return hit ?? null;
}

function offenders(file: string): string[] {
  const sf = parse(file);
  if (isClient(sf)) return [];
  const imports = new Map<string, string>();
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s)) continue;
    const named = s.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    const spec = (s.moduleSpecifier as ts.StringLiteral).text;
    for (const el of named.elements) imports.set(el.name.text, spec);
  }
  const clientTag = (tag: ts.JsxTagNameExpression) => {
    const spec = ts.isIdentifier(tag) && imports.get(tag.text);
    const target = spec && resolve(file, spec);
    return Boolean(target && isClient(parse(target)));
  };
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      clientTag(node.tagName)
    )
      for (const attr of node.attributes.properties) {
        const value =
          ts.isJsxAttribute(attr) &&
          attr.initializer &&
          ts.isJsxExpression(attr.initializer) &&
          attr.initializer.expression;
        if (
          value &&
          ts.isIdentifier(value) &&
          imports.get(value.text) === "lucide-react"
        )
          out.push(
            `${file}: <${node.tagName.getText(sf)} ${attr.getText(sf)}>`,
          );
      }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

test("no Server Component passes a lucide icon to a client component", () => {
  const files = globSync("{app,components}/**/*.tsx").map((f) =>
    f.replaceAll("\\", "/"),
  );
  assert.deepEqual(
    files.flatMap(offenders),
    [],
    'render the icon inside a "use client" file instead',
  );
});
