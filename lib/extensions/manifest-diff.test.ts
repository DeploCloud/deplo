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
  assert.deepEqual(d.asksMoreFor, ["ext.uptime.mute"]);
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

test("the diff shows a function that checks another resource, and another quota", () => {
  const next = {
    ...base,
    version: "1.1.0",
    actions: {
      "uptime.add": {
        permission: "ext.uptime.add_check",
        resource: { app: "appId" },
      },
      "uptime.ping": "view",
    },
    storage: { quotaMb: 100 },
  } as Manifest;
  const d = diffManifests(base, next, null);
  const add = { name: "uptime.add", permission: "ext.uptime.add_check" };
  assert.deepEqual(d.added.functions, [{ ...add, resource: "app: appId" }]);
  assert.deepEqual(d.removed.functions, [add]);
  assert.deepEqual(d.quotaMb, { before: 25, after: 100 }, "25 when unsaid");
  assert.equal(diffManifests(next, next, null).quotaMb, null);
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

test("a function permission given by default, or reaching further, asks for more", () => {
  const user = (over: Record<string, unknown>) =>
    ({
      ...base,
      version: "1.1.0",
      user_permissions: [{ ...base.user_permissions![0], ...over }],
    }) as Manifest;
  const extra = (u: Record<string, unknown>) =>
    ({
      ...base,
      version: "1.1.0",
      user_permissions: [...base.user_permissions!, u],
    }) as Manifest;
  const asks = (next: Manifest) => diffManifests(base, next, null).asksMore;
  const fresh = { name: "ext.uptime.mute", label: "Mute", reach: "team" };
  const none = { owner: false, member: false, viewer: false };
  assert.equal(
    asks(extra({ ...fresh, defaults: { ...none, viewer: true } })),
    true,
  );
  assert.equal(asks(extra({ ...fresh, defaults: none })), false);
  assert.equal(
    asks(extra({ ...fresh, reach: "instance", defaults: none })),
    false,
  );
  assert.equal(asks(user({ reach: "team" })), true, "resource to team widens");
  assert.equal(asks(user({ label: "Add an uptime check" })), false);
  assert.equal(
    asks(user({ defaults: { owner: true, member: true, viewer: true } })),
    false,
  );
  const d = diffManifests(
    base,
    user({ label: "Add a probe", reach: "team" }),
    null,
  );
  assert.deepEqual(d.changed, [
    {
      before: {
        name: "ext.uptime.add_check",
        label: "Add a check",
        reach: "resource",
        roles: ["owner", "member"],
      },
      after: {
        name: "ext.uptime.add_check",
        label: "Add a probe",
        reach: "team",
        roles: ["owner", "member"],
      },
    },
  ]);
  assert.deepEqual(d.added.userPermissions, []);
  assert.deepEqual(d.asksMoreFor, ["ext.uptime.add_check"]);
  // From instance to team narrows, but the roles it now goes to did not have it.
  const admins = user({ reach: "instance" });
  assert.equal(diffManifests(admins, user({}), null).asksMore, true);
  assert.equal(diffManifests(user({}), admins, null).asksMore, true);
  assert.equal(
    diffManifests(admins, user({ defaults: none }), null).asksMore,
    false,
  );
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
