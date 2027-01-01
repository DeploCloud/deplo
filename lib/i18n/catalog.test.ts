import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { createTranslator } from "next-intl";

import { RAW } from "./catalog";
import { LOCALES } from "./locales";
import clientAreas from "./messages/en/client";
import { leaves, parse, sampleValues } from "./messages-test-helpers";

function shape(message: string): string {
  const { args, tags } = parse(message);
  return [
    ...[...args].map(([n, t]) => `${n}:${t}`),
    ...[...tags].map((t) => `<${t}>`),
  ]
    .sort()
    .join(" ");
}

const en = leaves(RAW.en);

describe("i18n catalog", () => {
  test("every language has the same areas as English", () => {
    for (const locale of LOCALES)
      assert.deepEqual(
        Object.keys(RAW[locale]).sort(),
        Object.keys(RAW.en).sort(),
        `${locale}: add the area to lib/i18n/messages/${locale}/index.ts`,
      );
  });

  test("every language has every English key", () => {
    for (const locale of LOCALES) {
      const mine = leaves(RAW[locale]);
      const missing = [...en.keys()].filter((k) => !mine.has(k));
      assert.deepEqual(missing, [], `${locale} misses keys`);
    }
  });

  test("no language keeps a key English no longer has", () => {
    for (const locale of LOCALES) {
      const stale = [...leaves(RAW[locale]).keys()].filter((k) => !en.has(k));
      assert.deepEqual(stale, [], `${locale} has keys English dropped`);
    }
  });

  test("a translation keeps the English placeholders, plurals and tags", () => {
    const wrong: string[] = [];
    for (const locale of LOCALES)
      for (const [key, message] of leaves(RAW[locale]))
        if (en.has(key) && shape(message) !== shape(en.get(key)!))
          wrong.push(
            `${locale} ${key}: ${shape(message)} vs ${shape(en.get(key)!)}`,
          );
    assert.deepEqual(wrong, []);
  });

  test("every message is valid ICU in every language", () => {
    const broken: string[] = [];
    for (const locale of LOCALES) {
      const t = createTranslator({
        locale,
        messages: RAW[locale] as never,
        onError: (e) => broken.push(`${locale}: ${e.message}`),
      });
      for (const [key, message] of leaves(RAW[locale]))
        (t.markup as (k: string, v: unknown) => string)(
          key,
          sampleValues(message),
        );
    }
    assert.deepEqual(broken, []);
  });

  test("no message says Deplo: the name is {brand}", () => {
    const named: string[] = [];
    for (const locale of LOCALES)
      for (const [key, message] of leaves(RAW[locale]))
        if (/\bDeplo\b/.test(message)) named.push(`${locale} ${key}`);
    assert.deepEqual(named, []);
  });

  test("an area a client component reads is sent to the client", () => {
    const used = new Set<string>();
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name !== "node_modules" && !e.name.startsWith(".")) walk(p);
        } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
          for (const m of readFileSync(p, "utf8").matchAll(
            /useTranslations\(\s*(?:"([^".]+)[^"]*")?\s*\)/g,
          )) {
            assert.ok(m[1], `${p}: useTranslations needs a namespace`);
            used.add(m[1]);
          }
        }
      }
    };
    for (const root of ["app", "components", "lib"]) walk(root);
    const missing = [...used].filter((a) => !(a in clientAreas));
    assert.deepEqual(
      missing,
      [],
      "add them to every lib/i18n/messages/<locale>/client.ts",
    );
  });

  // A number before a noun reads "1 servers" in one of its forms: it takes a plural.
  test("a count next to a noun is a plural", () => {
    // Never 1 where they are shown, or a unit ("{seconds}s").
    const AT_LEAST_TWO = new Set([
      "servers.agentUpdate.banner.many",
      "servers.agentUpdate.banner.manyUnlinked",
      "app.runtimeNotice.partialTitle",
      "errors.apps.composeArgs.tooMany",
      "errors.backups.destination.s3Args.tooMany",
      "errors.auth.tooManyAttempts.seconds",
      "errors.move.run.versionsDiffer",
      "errors.move.run.updateOldFirst",
      "errors.move.run.updateThisFirst",
    ]);
    const NOT_A_NOUN =
      /^(of|more|in|selected|on|failed|min|could|running|used|granted|free|up|met)$/;
    const bare: string[] = [];
    for (const [key, message] of en) {
      if (AT_LEAST_TWO.has(key)) continue;
      if (/\{\w+\}s\b/.test(message)) bare.push(`${key}: ${message}`);
      for (const m of message.matchAll(
        /\{(count|total|bad|running|n)\} ([A-Za-z]+)/g,
      ))
        if (!NOT_A_NOUN.test(m[2])) bare.push(`${key}: ${message}`);
    }
    assert.deepEqual(bare, []);
  });
});
