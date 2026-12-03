import { test } from "node:test";
import assert from "node:assert/strict";

import { resolveEnvEntries } from "./env-resolve";
import type { SharedVarEntry, TargetedEnvEntry } from "./env-resolve";

const APP = "prj-1";
const ALL = ["production", "preview"] as const;

function envVar(
  key: string,
  targets: TargetedEnvEntry["targets"],
  appId = APP,
): TargetedEnvEntry {
  return { appId, key, valueEnc: `enc(${key})`, targets, type: "plain" };
}

function shared(
  key: string,
  targets: SharedVarEntry["targets"] = [...ALL],
  tag = key,
): SharedVarEntry {
  return { key, valueEnc: `enc(${tag})`, targets, type: "plain" };
}

const keys = (es: { key: string }[]) => es.map((e) => e.key);
const fold = (es: { key: string; valueEnc: string }[]) => {
  const o: Record<string, string> = {};
  for (const e of es) o[e.key] = e.valueEnc;
  return o;
};

test("production picks only production-tagged app vars", () => {
  const vars = [
    envVar("PROD_ONLY", ["production"]),
    envVar("PREVIEW_ONLY", ["preview"]),
    envVar("BOTH", ["production", "preview"]),
  ];
  assert.deepEqual(keys(resolveEnvEntries("production", APP, vars, [])), [
    "PROD_ONLY",
    "BOTH",
  ]);
});

test("vars from a different app are ignored", () => {
  const vars = [envVar("OTHER", ["production"], "prj-2")];
  assert.deepEqual(resolveEnvEntries("production", APP, vars, []), []);
});

test("a linked shared var reaches a runtime only when it targets it", () => {
  const s = [shared("SHARED", ["production"])];
  assert.deepEqual(keys(resolveEnvEntries("production", APP, [], s)), [
    "SHARED",
  ]);
  assert.deepEqual(resolveEnvEntries("preview", APP, [], s), []);
});

test("full precedence order: app-own < linked shared", () => {
  const key = "DATABASE_URL";
  const out = resolveEnvEntries(
    "production",
    APP,
    [envVar(key, [...ALL])],
    [shared(key, [...ALL], "link")],
  );
  assert.deepEqual(
    out.map((e) => e.valueEnc),
    [`enc(${key})`, "enc(link)"],
  );
  assert.equal(fold(out)[key], "enc(link)");
});

test("parity: a per-app link (old shared group) overrides the app's own var", () => {
  const key = "API_URL";
  const out = resolveEnvEntries(
    "production",
    APP,
    [envVar(key, ["production"])],
    [shared(key, ["production"], "link")],
  );
  assert.equal(fold(out)[key], "enc(link)");
});

test("within the shared layer, the later entry wins on a key collision", () => {
  const out = resolveEnvEntries(
    "production",
    APP,
    [],
    [
      shared("K", ["production"], "older"),
      shared("K", ["production"], "newer"),
    ],
  );
  assert.equal(fold(out)["K"], "enc(newer)");
});

test("a preview override beats the app's own var AND a linked shared var", () => {
  const out = resolveEnvEntries(
    "preview",
    APP,
    [envVar("DATABASE_URL", ["production", "preview"])],
    [shared("DATABASE_URL", ["production", "preview"], "team-default")],
    [{ key: "DATABASE_URL", valueEnc: "enc(scratch)", type: "plain" as const }],
  );
  assert.equal(fold(out)["DATABASE_URL"], "enc(scratch)");
  assert.deepEqual(
    out.map((e) => e.valueEnc),
    ["enc(DATABASE_URL)", "enc(team-default)", "enc(scratch)"],
  );
});

test("an override can introduce a key that exists nowhere else", () => {
  const out = resolveEnvEntries(
    "preview",
    APP,
    [],
    [],
    [{ key: "PREVIEW_ONLY", valueEnc: "enc(v)", type: "plain" as const }],
  );
  assert.deepEqual(keys(out), ["PREVIEW_ONLY"]);
});

test("overrides NEVER reach production, even when supplied", () => {
  const out = resolveEnvEntries(
    "production",
    APP,
    [envVar("DATABASE_URL", ["production", "preview"])],
    [],
    [{ key: "DATABASE_URL", valueEnc: "enc(scratch)", type: "plain" as const }],
  );
  assert.equal(fold(out)["DATABASE_URL"], "enc(DATABASE_URL)");
});

test("omitting overrides leaves every existing caller byte-identical", () => {
  const vars = [envVar("X", ["production", "preview"])];
  const sharedVars = [shared("Y", ["production", "preview"], "s")];
  assert.deepEqual(
    resolveEnvEntries("preview", APP, vars, sharedVars),
    resolveEnvEntries("preview", APP, vars, sharedVars, []),
  );
});
