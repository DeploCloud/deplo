import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

// The screens a non-expert meets first speak of the app, not of the machinery under it.
// `docker-image` is the source's id, not copy.
const MACHINE_WORDS = /\bcontainers?\b|\bdocker\b(?!-image)/i;

const CORE_SURFACES = [
  "components/apps/app-status-dot/status-renderer.tsx",
  "components/storage/database-status-badge.tsx",
  "components/apps/app-lifecycle.tsx",
  "components/apps/app-card.tsx",
  "components/apps/app-controls.tsx",
  "components/apps/live-logs.tsx",
  "components/apps/container-logs.tsx",
  "components/apps/new-app-wizard/configure-step.tsx",
  "components/storage/create-database.tsx",
  "components/storage/database-fields.tsx",
  "components/apps/settings/rebuild-container-row.tsx",
  "components/layout/nav-config/app-nav.ts",
  "components/layout/nav-config/database-nav.ts",
  "lib/data/apps/lifecycle.ts",
];

test("the core screens never say container or Docker", () => {
  const offenders: string[] = [];
  for (const file of CORE_SURFACES) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node: ts.Node) => {
      const text =
        ts.isStringLiteralLike(node) ||
        ts.isTemplateLiteralToken(node) ||
        ts.isJsxText(node)
          ? node.text
          : null;
      if (
        text &&
        MACHINE_WORDS.test(text) &&
        !ts.isImportDeclaration(node.parent)
      ) {
        const line =
          source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        offenders.push(`${file}:${line}: ${text.trim().slice(0, 80)}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  assert.deepEqual(offenders, []);
});
