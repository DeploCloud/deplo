import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  parseDbSchema,
  parseManifest,
  STORAGE_CALLS,
} from "@deplocloud/sdk/manifest";
import { ERROR_CODES } from "@deplocloud/sdk/ui";
import {
  API_CODES,
  LIMIT_NAMES,
  LOCALES,
  STAFF_CODES,
} from "../src/shared/types";
import * as worker from "../src/worker";
import { json, ROOT } from "./host";

const parsed = parseManifest(json("manifest.json"));
assert.ok(parsed.ok, parsed.ok ? "" : parsed.errors.join("\n"));
const { manifest } = parsed;

test("the manifest validates and every permission of a function is declared", () => {
  assert.equal(manifest.profile, "hosting");
  const declared = manifest.user_permissions!.map((p) => p.name);
  assert.equal(declared.length, 13);
  assert.deepEqual(
    [...new Set(Object.values(manifest.actions!))].sort(),
    [...declared].sort(),
  );
  for (const p of manifest.user_permissions!) {
    assert.equal(p.reach, "instance");
    assert.deepEqual(p.defaults, {
      owner: false,
      member: false,
      viewer: false,
    });
  }
  const db = parseDbSchema(json("db/schema.json"));
  assert.ok(db.ok, db.ok ? "" : db.errors.join("\n"));
});

test("a permission has one name, in the manifest and in English", () => {
  for (const p of manifest.user_permissions!)
    assert.equal(p.label, messages("en")[`permissions.${p.name}`]);
});

test("every function, schedule, event and webhook of the manifest is exported, and nothing else", () => {
  const names = (o: object) => Object.keys(o).sort();
  assert.deepEqual(names(worker), [
    "events",
    "functions",
    "schedules",
    "webhooks",
  ]);
  assert.deepEqual(names(worker.functions), names(manifest.actions!));
  assert.deepEqual(
    names(worker.schedules),
    manifest.schedules!.map((s) => s.id).sort(),
  );
  assert.deepEqual(
    names(worker.webhooks),
    manifest.webhooks!.map((w) => w.id),
  );
  assert.deepEqual(
    names(worker.events),
    manifest.permissions
      .filter((p) => p.startsWith("events.subscribe: "))
      .map((p) => p.slice("events.subscribe: ".length))
      .sort(),
  );
});

const messages = (lang: string) =>
  json(`locales/${lang}.json`) as Record<string, string>;
const sources = (dir: string, except?: string): string[] =>
  readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && !(except && f.startsWith(except)))
    .map((f) => readFileSync(join(ROOT, dir, f), "utf8"));

test("the manifest asks for every action the code calls, and for no other", () => {
  const needs: Record<string, string> = {
    ...STORAGE_CALLS,
    "net.fetch": "net.fetch.approved",
  };
  // A page calls the functions of the worker, and two have the name of an action.
  const called = sources("src", "pages").flatMap((s) =>
    [...s.matchAll(/\b(?:call|attempt|act|actOrGone)\(\s*"([a-z_.]+)"/g)].map(
      ([, action]) => needs[action] ?? action,
    ),
  );
  assert.deepEqual(
    [...new Set([...called, "cron"])].sort(),
    // Schedules and events have their own test, above.
    manifest.permissions.filter((p) => !p.startsWith("events.")).sort(),
  );
});

test("the six locales have the same keys, and every ui key a page uses exists", () => {
  const en = Object.keys(messages("en"));
  for (const lang of LOCALES) {
    assert.deepEqual(Object.keys(messages(lang)), en, lang);
    for (const [key, text] of Object.entries(messages(lang))) {
      assert.ok(text.trim(), `${lang}: ${key} is empty`);
      assert.deepEqual(
        (text.match(/\{\w+\}/g) ?? []).sort(),
        (messages("en")[key].match(/\{\w+\}/g) ?? []).sort(),
        `${lang}: ${key} has other placeholders`,
      );
    }
  }
  const need = [
    "name",
    "description",
    ...manifest.user_permissions!.map((p) => `permissions.${p.name}`),
    ...manifest.ui!.pages!.map((p) => `pages.${p.path}.title`),
    ...manifest.webhooks!.map((w) => `webhooks.${w.id}.label`),
    ...[...API_CODES, ...STAFF_CODES, ...ERROR_CODES].map(
      (c) => `ui.error.${c}`,
    ),
    ...[...LIMIT_NAMES, "dedicated_ips"].map((l) => `ui.common.limit.${l}`),
    ...readdirSync(join(ROOT, "src/pages")).flatMap((f) => {
      const area = f.replace(/\.ts$/, "");
      return [`ui.${area}.title`, `ui.${area}.intro`];
    }),
    // A key built from a value is `ui.x.${value}`: only whole ones can be checked here.
    ...sources("src").flatMap((s) =>
      [...s.matchAll(/["'`](ui\.[A-Za-z0-9_.]+)["'`]/g)].map((m) => m[1]),
    ),
  ];
  assert.deepEqual(
    need.filter((k) => !en.includes(k)),
    [],
  );
});

test("the product is never named: a white label shows its own", () => {
  for (const lang of LOCALES)
    for (const [key, text] of Object.entries(messages(lang)))
      assert.ok(!/\bDeplo\b/.test(text), `${lang}: ${key} names Deplo`);
});

test("a page writes text, never HTML, and only host.ts names the host", () => {
  for (const s of sources("src"))
    assert.ok(!/(\.|\b)(inner|outer)HTML\s*[:=]|insertAdjacentHTML/.test(s));
  for (const f of readdirSync(join(ROOT, "src"), {
    recursive: true,
    encoding: "utf8",
  }))
    if (f.endsWith(".ts") && f !== join("shared", "host.ts"))
      assert.ok(
        !readFileSync(join(ROOT, "src", f), "utf8").includes("__deplo"),
        f,
      );
});
