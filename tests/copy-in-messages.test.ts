import { test } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import ts from "typescript";

// Copy lives in lib/i18n/messages (ADR-0054). Text still written in JSX only goes down.
const TEXT_IN_JSX = 1234;

const VISIBLE_PROPS = new Set([
  "alt",
  "aria-label",
  "content",
  "description",
  "info",
  "label",
  "lead",
  "placeholder",
  "title",
]);

function textInJsx(file: string): number {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let count = 0;
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node) && /\p{L}/u.test(node.text)) count++;
    else if (
      ts.isJsxAttribute(node) &&
      VISIBLE_PROPS.has(node.name.getText(source)) &&
      node.initializer &&
      ts.isStringLiteral(node.initializer) &&
      /\p{L}/u.test(node.initializer.text)
    )
      count++;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return count;
}

test("text in JSX only goes down", () => {
  let count = 0;
  for (const file of globSync(["app/**/*.tsx", "components/**/*.tsx"]))
    if (!file.endsWith(".test.tsx")) count += textInJsx(file);
  assert.ok(
    count <= TEXT_IN_JSX,
    `${count - TEXT_IN_JSX} new: put the text in lib/i18n/messages, in all six languages`,
  );
  assert.equal(count, TEXT_IN_JSX, `it went down: set TEXT_IN_JSX to ${count}`);
});
