import { test } from "node:test";
import assert from "node:assert/strict";

import { coolifyApplication } from "./applications";
import { coolifyEnvBlob, withoutPanelInternals } from "./env";
import { parseEnvBlob } from "../../map/env";

test("coolifyEnvBlob takes the resolved value and leaves previews behind", () => {
  const r = coolifyEnvBlob([
    { key: "APP_KEY", value: "$SERVICE_PASSWORD_APP", real_value: "aB3k9" },
    { key: "PLAIN", value: "yes" },
    { key: "ONLY_PREVIEW", value: "x", is_preview: true },
    { key: "BUILT", value: "b", is_buildtime: true, is_runtime: false },
    { key: "SHARED", value: "{{team.SMTP_HOST}}" },
    { key: "  ", value: "dropped" },
  ]);
  assert.equal(
    r.blob,
    "APP_KEY=aB3k9\nPLAIN=yes\nBUILT=b\nSHARED={{team.SMTP_HOST}}",
  );
  assert.deepEqual(r.previewKeys, ["ONLY_PREVIEW"]);
  assert.equal(r.previewBlob, "ONLY_PREVIEW=x");
  assert.deepEqual(r.buildOnlyKeys, ["BUILT"]);
  assert.deepEqual(r.sharedRefs, [
    { key: "SHARED", level: "team", sharedKey: "SMTP_HOST", whole: true },
  ]);
  assert.equal(r.masked, false);
});

test("a reference is read off the stored value, not the resolved one", () => {
  const r = coolifyEnvBlob([
    { key: "SMTP_HOST", value: "{{team.SMTP_HOST}}", real_value: "mail.acme" },
    {
      key: "URL",
      value: "https://{{server.HOST}}/api",
      real_value: "https://h/api",
    },
    { key: "PREVIEW_REF", value: "{{team.X}}", is_preview: true },
  ]);
  assert.equal(r.blob, "SMTP_HOST=mail.acme\nURL=https://h/api");
  assert.deepEqual(r.sharedRefs, [
    { key: "SMTP_HOST", level: "team", sharedKey: "SMTP_HOST", whole: true },
    { key: "URL", level: "server", sharedKey: "HOST", whole: false },
  ]);
});

test("coolifyEnvBlob says when the values never arrived", () => {
  const r = coolifyEnvBlob([{ key: "APP_KEY" }, { key: "PLAIN" }]);
  assert.equal(r.masked, true);
  assert.equal(coolifyEnvBlob([]).masked, false);
});

test("coolifyEnvBlob names the variables the panel would not answer for", () => {
  const r = coolifyEnvBlob([
    { key: "PLAIN", value: "yes" },
    { key: "DB_PASSWORD", is_shown_once: true },
    { key: "EMPTY_ON_PURPOSE", value: "" },
  ]);
  assert.equal(r.masked, false);
  assert.deepEqual(r.unreadableKeys, ["DB_PASSWORD"]);
  assert.equal(r.blob, "PLAIN=yes\nDB_PASSWORD=\nEMPTY_ON_PURPOSE=");
});

test("a variable nobody ever set is empty, not one the panel kept back", () => {
  const r = coolifyEnvBlob([{ key: "MODE", value: null, real_value: null }]);
  assert.equal(r.masked, false);
  assert.deepEqual(r.unreadableKeys, []);
  assert.equal(r.blob, "MODE=");
});

test("coolifyEnvBlob carries the panel's shown-once flag, and only that", () => {
  const r = coolifyEnvBlob([
    { key: "API_TOKEN", value: "t0k3n", is_shown_once: true },
    { key: "DB_PASSWORD", is_shown_once: true },
    { key: "STRIPE_SECRET", value: "sk_live", is_shown_once: false },
  ]);
  assert.deepEqual(r.secretKeys, ["API_TOKEN"]);
  assert.deepEqual(r.unreadableKeys, ["DB_PASSWORD"]);
  const app = coolifyApplication(
    { uuid: "a1", name: "web", build_pack: "nixpacks" } as never,
    { env: r.blob, secretEnvKeys: r.secretKeys },
  );
  assert.deepEqual(app.secretEnvKeys, ["API_TOKEN"]);
});

test("a dollar the panel would have interpolated is named; a literal one is not", () => {
  const r = coolifyEnvBlob([
    { key: "LITERAL", value: "pa$$w0rd$1", is_literal: true },
    { key: "OPEN", value: "pa$$w0rd$1", is_literal: false },
    {
      key: "REF",
      value: "{{project.SHARED}}",
      real_value: "x$y",
      is_literal: false,
    },
    { key: "PLAIN", value: "hello", is_literal: false },
  ]);
  assert.deepEqual(r.interpolatedKeys, ["OPEN"]);
  assert.match(r.blob, /LITERAL=pa\$\$w0rd\$1/);
});

test("a multi-line value survives the blob it travels in", () => {
  const key = "-----BEGIN PLAIN-----\nLINE1\nLINE2\n-----END PLAIN-----";
  const r = coolifyEnvBlob([
    { key: "PLAIN_MULTI", value: key },
    { key: "AFTER", value: "still here" },
  ]);
  assert.deepEqual(parseEnvBlob(r.blob), [
    { key: "PLAIN_MULTI", value: key },
    { key: "AFTER", value: "still here" },
  ]);
});

test("a value holding a space and a hash is not read as a comment", () => {
  const r = coolifyEnvBlob([
    { key: "PASS", value: "abc #1" },
    { key: "NEXT", value: "1" },
  ]);
  assert.deepEqual(parseEnvBlob(r.blob), [
    { key: "PASS", value: "abc #1" },
    { key: "NEXT", value: "1" },
  ]);
});

test("a multi-line value the panel already quoted is not quoted twice", () => {
  const r = coolifyEnvBlob([
    { key: "QUOTED", value: "'-----BEGIN-----\nBODY\n-----END-----'" },
  ]);
  assert.deepEqual(parseEnvBlob(r.blob), [
    { key: "QUOTED", value: "-----BEGIN-----\nBODY\n-----END-----" },
  ]);
});

test("Coolify's own bookkeeping never becomes a shared variable", () => {
  const blob = [
    "COOLIFY_SERVER_UUID=abc",
    "COOLIFY_SERVER_NAME=localhost",
    "SMTP_HOST=mail.acme.test",
  ].join("\n");
  assert.equal(withoutPanelInternals(blob), "SMTP_HOST=mail.acme.test");
  assert.equal(withoutPanelInternals("A=1\nB=2"), "A=1\nB=2");
});

test("a value that holds quotes of both kinds, or starts with one, arrives whole", () => {
  const rows = [
    { key: "MAIL_FROM", value: '"Acme" <no-reply@acme.com>' },
    { key: "TEMPLATE", value: '<p class="a">\nit\'s=here\n</p>' },
    { key: "LAST", value: "'q'" },
    { key: "PORT", value: "3000" },
  ];
  assert.deepEqual(parseEnvBlob(coolifyEnvBlob(rows).blob), [
    rows[0],
    rows[1],
    { key: "LAST", value: "q" },
    rows[3],
  ]);
});
