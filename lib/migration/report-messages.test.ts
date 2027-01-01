import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import {
  parse,
  TYPE,
  type MessageFormatElement,
} from "@formatjs/icu-messageformat-parser";
import ts from "typescript";

import en from "../i18n/messages/en/errors/migrations.json";
import { localizeErrorText } from "../i18n/error-match";
import { LOCALES } from "../i18n/locales";
import { translateError, type ErrorKey } from "../i18n/user-error";
import { withPanel } from "./map/source-platform";
import { lines, reason, reportText, type ReportKey } from "./report-text";

const PANEL = "Dokploy (old.acme.com)";
// A reason of ours, so a line that hands it on as anything but the reason leaves it in English.
const WHY = "certificate.adminHere";

const MESSAGES: [ReportKey, string][] = [];
(function walk(node: unknown, path: string) {
  if (typeof node === "string") MESSAGES.push([path as ReportKey, node]);
  else
    for (const [k, v] of Object.entries(node as object))
      walk(v, path ? `${path}.${k}` : k);
})(en.report, "");

// Every value an argument can take that changes the wording.
function valuesOf(text: string): Map<string, (string | number)[]> {
  const out = new Map<string, (string | number)[]>();
  (function walk(els: MessageFormatElement[]) {
    for (const el of els) {
      if (el.type === TYPE.argument && !out.has(el.value))
        out.set(el.value, [
          el.value === "error" ? reportText(WHY) : `acme-${el.value}`,
        ]);
      if (el.type !== TYPE.select && el.type !== TYPE.plural) continue;
      const options = Object.keys(el.options);
      out.set(
        el.value,
        el.type === TYPE.plural
          ? [...(options.includes("=0") ? [0] : []), 1, 3]
          : options.map((o) => (o === "other" ? `acme-${el.value}` : o)),
      );
      for (const o of Object.values(el.options)) walk(o.value);
    }
  })(parse(text));
  return out;
}

function wordings(text: string): Record<string, string | number>[] {
  let out: Record<string, string | number>[] = [{}];
  for (const [name, values] of valuesOf(text))
    if (name !== "brand" && name !== "panel")
      out = out.flatMap((p) => values.map((v) => ({ ...p, [name]: v })));
  return out;
}

test("every line of a report is found again from its English, in every language", () => {
  const wrong: string[] = [];
  for (const [key, text] of MESSAGES)
    for (const params of wordings(text)) {
      const stored = withPanel(reportText(key, params), PANEL);
      for (const locale of LOCALES) {
        const want = translateError(
          locale,
          `migrations.report.${key}` as ErrorKey,
          {
            panel: PANEL,
            ...params,
            ...("error" in params && {
              error: translateError(locale, `migrations.report.${WHY}`),
            }),
          },
        );
        if (localizeErrorText(locale, stored) !== want)
          wrong.push(`${key} ${locale}: ${stored}`);
      }
    }
  assert.deepEqual(wrong.slice(0, 20), []);
});

test("a reason inside a line, and lines one under the other, are translated too", () => {
  const stored = withPanel(
    lines(
      reportText("backups.pointsLost", {
        count: 2,
        destination: "offsite",
        error: reportText("backups.whyNoKey"),
      }),
      reportText("backups.keepServer"),
      reportText("database.refused", {
        error: reason(new Error(reportText("host.agentSilent"))),
      }),
    ),
    PANEL,
  );
  assert.equal(
    localizeErrorText("it", stored),
    [
      `2 punti di ripristino su offsite non sono stati portati qui: ${PANEL} non ha inviato la chiave con cui sono cifrati. Ripristina da ${PANEL}.`,
      "Conserva quel server finché non ti servono più.",
      `Non è stato possibile creare il database: ${translateError("it", "migrations.report.host.agentSilent")}`,
    ].join("\n"),
  );
});

// What reaches only a log, the API, another Deplo or a shell, and never a report.
const NOT_SHOWN = [
  /^\[migration\]/,
  /^(query|mutation) /,
  /^(psql|sh|clickhouse-client) -/,
  / is not null and not exists |^exists \(select|^select /,
  /^Deplo cannot (stop|start) a /,
  /^This team has no Viewer role\.$/,
  /^another control plane took over migration /,
  /^the destination would not stop$/,
  /^import from another platform$/,
  /^a TLS certificate's private key$/,
  /^the panel's API token$/,
  /^Bearer \$\{\}$/,
  /^\$\{\} in \$\{\}$/,
  /^The panel address$/,
  // Names of a row, never a sentence.
  /^(Deplo \(\$\{\}\)|\$\{\} to \$\{\})$/,
  /^(Shared variables|backup destinations|the (other )?panel|lease lost)$/,
  // No caller reads the notes of these two.
  /is a mounted DIRECTORY on \{panel\}|did not come with its contents - re-add it/,
];

function sentences(file: string): string[] {
  const found: string[] = [];
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  (function walk(node: ts.Node) {
    if (ts.isImportDeclaration(node)) return;
    const text = ts.isStringLiteralLike(node)
      ? node.text
      : ts.isTemplateExpression(node)
        ? node.head.text +
          node.templateSpans.map((s) => `\${}${s.literal.text}`).join("")
        : "";
    // Two words in a row: a list separator, a path or a cron expression has none.
    if (/[A-Za-z']{2,} [A-Za-z'({$]+/.test(text)) found.push(text);
    ts.forEachChild(node, walk);
  })(source);
  return found;
}

test("the code writes every report line from a message", () => {
  // migration-export answers another Deplo, whose own report words it.
  const files = [
    "lib/migration",
    "lib/data/migration-data",
    "lib/data/migration-import",
    "lib/data/migration-runner",
  ].flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts") && !/\.test\.|-test-helpers/.test(f))
      .map((f) => `${dir}/${f}`),
  );
  assert.ok(files.length > 60, String(files.length));
  const raw = files.flatMap((f) =>
    sentences(f)
      .filter((s) => !NOT_SHOWN.some((ok) => ok.test(s)))
      .map((s) => `${f}: ${s}`),
  );
  assert.deepEqual(raw, [], "write it in errors/migrations.json, report.*");
});

// A source Deplo sends these five ready-made, in its own English.
test("what another Deplo says it could not read is a message here", () => {
  const source = readFileSync("lib/data/migration-export/workloads.ts", "utf8");
  for (const [key, text] of Object.entries(en.report.unreadable))
    for (const part of text.split(/\{(?!panel)\w+\}/))
      assert.ok(source.includes(part), `${key}: ${part}`);
});
