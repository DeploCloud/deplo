import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { createTranslator } from "next-intl";

import { CLIENT_AREAS, RAW } from "./catalog";
import { LOCALES, PUBLISHED, type Locale } from "./locales";

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.set(key, v);
    else for (const [kk, vv] of leaves(v, key)) out.set(kk, vv);
  }
  return out;
}

// Arguments and tags of an ICU message, reading inside plural and select branches.
function parse(message: string): {
  args: Map<string, string>;
  tags: Set<string>;
} {
  const args = new Map<string, string>();
  const tags = new Set<string>();
  let i = 0;
  const text = (nested: boolean): void => {
    while (i < message.length) {
      const c = message[i];
      if (c === "'" && /['{}<]/.test(message[i + 1] ?? "")) {
        const end =
          message[i + 1] === "'" ? i + 1 : message.indexOf("'", i + 1);
        i = end < 0 ? message.length : end + 1;
      } else if (c === "<" && /^<\/?[A-Za-z]\w*>/.test(message.slice(i))) {
        const tag = /^<\/?([A-Za-z]\w*)>/.exec(message.slice(i))!;
        tags.add(tag[1]);
        i += tag[0].length;
      } else if (c === "{") {
        i++;
        argument();
      } else if (c === "}" && nested) {
        i++;
        return;
      } else i++;
    }
  };
  const argument = (): void => {
    const head = /^\s*(\w+)\s*(?:,\s*(\w+)\s*)?/.exec(message.slice(i))!;
    i += head[0].length;
    const type = head[2] ?? "";
    args.set(head[1], type);
    if (/^(plural|select|selectordinal)$/.test(type)) {
      while (i < message.length && message[i] !== "}") {
        if (message[i] === "{") {
          i++;
          text(true);
        } else i++;
      }
    } else while (i < message.length && message[i] !== "}") i++;
    i++;
  };
  text(false);
  return { args, tags };
}

function shape(message: string): string {
  const { args, tags } = parse(message);
  return [
    ...[...args].map(([n, t]) => `${n}:${t}`),
    ...[...tags].map((t) => `<${t}>`),
  ]
    .sort()
    .join(" ");
}

function sampleValues(message: string): Record<string, unknown> {
  const { args, tags } = parse(message);
  const values: Record<string, unknown> = {};
  for (const [name, type] of args)
    values[name] = /^(plural|selectordinal|number)$/.test(type)
      ? 2
      : /^(date|time)$/.test(type)
        ? new Date(0)
        : type === "select"
          ? "other"
          : "x";
  for (const tag of tags) values[tag] = (chunks: string) => chunks;
  return values;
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

  test("a published language has every English key", () => {
    for (const locale of PUBLISHED) {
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
    const missing = [...used].filter(
      (a) => !(CLIENT_AREAS as readonly string[]).includes(a),
    );
    assert.deepEqual(
      missing,
      [],
      "add them to CLIENT_AREAS in lib/i18n/catalog.ts",
    );
  });

  test("coverage of each draft", (t) => {
    for (const locale of LOCALES.filter((l) => !PUBLISHED.includes(l))) {
      const have = [...leaves(RAW[locale as Locale]).keys()].filter((k) =>
        en.has(k),
      ).length;
      t.diagnostic(`${locale}: ${Math.floor((have / en.size) * 100)}%`);
    }
  });
});
