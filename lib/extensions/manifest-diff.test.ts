import { test } from "node:test";
import assert from "node:assert/strict";

import type { Manifest } from "@deplocloud/sdk/manifest";

import { diffManifests } from "./manifest-diff";
import { plainSentences } from "./plain";

const base = {
  schemaVersion: 1,
  slug: "uptime",
  name: "Uptime",
  description: "Checks that apps answer.",
  version: "1.0.0",
  author: { name: "Acme Labs" },
  license: "MIT",
  compat: { apiVersion: "v1", deploMin: "0.1.0", deploMax: null },
  permissions: ["apps.list", "net.fetch: old.example.com", "cron"],
  user_permissions: [
    {
      name: "ext.uptime.add_check",
      label: "Add a check",
      reach: "resource",
      defaults: { owner: true, member: true, viewer: false },
    },
  ],
  actions: { "uptime.add": "ext.uptime.add_check", "uptime.ping": "view" },
  schedules: [{ id: "probe", cron: "* * * * *" }],
  worker: { entry: "worker/index.mjs", runtime: "quickjs" },
} as Manifest;

test("the diff lists what an update adds and removes, a changed schedule on both sides", () => {
  const next = {
    ...base,
    version: "1.1.0",
    permissions: [
      "apps.list",
      "apps.delete",
      "net.fetch: new.example.com",
      "cron",
    ],
    user_permissions: [
      {
        name: "ext.uptime.mute",
        label: "Mute alerts",
        reach: "team",
        defaults: { owner: true, member: false, viewer: false },
      },
    ],
    actions: { "uptime.mute": "ext.uptime.mute", "uptime.ping": "view" },
    schedules: [{ id: "probe", cron: "*/5 * * * *" }],
    ui: { entry: "dist/index.mjs", pages: [{ path: "/", title: "Uptime" }] },
  } as Manifest;
  const d = diffManifests(base, next, {
    errors: [],
    addedTables: ["checks"],
    addedColumns: [{ table: "probes", column: "note" }],
    relaxedColumns: [{ table: "probes", column: "score" }],
    addedIndexes: [],
  });
  assert.equal(d.asksMore, true);
  assert.deepEqual(d.added.permissions, [
    "apps.delete",
    "net.fetch: new.example.com",
  ]);
  assert.deepEqual(d.removed.permissions, ["net.fetch: old.example.com"]);
  assert.deepEqual(d.added.userPermissions, [
    {
      name: "ext.uptime.mute",
      label: "Mute alerts",
      reach: "team",
      roles: ["owner"],
    },
  ]);
  assert.deepEqual(
    d.removed.userPermissions.map((u) => u.name),
    ["ext.uptime.add_check"],
  );
  assert.deepEqual(d.added.functions, [
    { name: "uptime.mute", permission: "ext.uptime.mute" },
  ]);
  assert.deepEqual(d.removed.functions, [
    { name: "uptime.add", permission: "ext.uptime.add_check" },
  ]);
  assert.deepEqual(d.added.schedules, [{ id: "probe", cron: "*/5 * * * *" }]);
  assert.deepEqual(d.removed.schedules, [{ id: "probe", cron: "* * * * *" }]);
  assert.deepEqual(d.added.pages, [{ path: "/", title: "Uptime" }]);
  assert.deepEqual(d.added.db, [
    { kind: "table", table: "checks" },
    { kind: "column", table: "probes", column: "note" },
    { kind: "optional", table: "probes", column: "score" },
  ]);
  assert.deepEqual(d.removed.db, []);
});

test("an update that only drops something asks for nothing more", () => {
  const next = {
    ...base,
    version: "1.0.1",
    permissions: ["apps.list", "cron"],
  };
  const d = diffManifests(base, next, null);
  assert.equal(d.asksMore, false);
  assert.deepEqual(d.added.permissions, []);
  assert.deepEqual(d.removed.permissions, ["net.fetch: old.example.com"]);
  const same = diffManifests(base, { ...base, version: "1.0.1" }, null);
  assert.equal(same.asksMore, false);
  assert.ok(Object.values(same.added).every((l) => l.length === 0));
  assert.ok(Object.values(same.removed).every((l) => l.length === 0));
});

test("plain sentences group catalog names, sensitive first, with each parameter", () => {
  const s = plainSentences([
    "apps.list",
    "apps.read",
    "apps.delete",
    "net.fetch: status.example.com",
    "storage.write",
    "storage.read",
    "servers.manage",
  ]);
  assert.deepEqual(
    s.map((x) => [x.key, x.param ?? null, x.names, x.sensitive]),
    [
      ["appsDelete", null, ["apps.delete"], true],
      ["appsRead", null, ["apps.list", "apps.read"], false],
      ["serversManage", null, ["servers.manage"], false],
      ["storage", null, ["storage.write", "storage.read"], false],
      ["fetch", "status.example.com", ["net.fetch: status.example.com"], false],
    ],
  );
});
