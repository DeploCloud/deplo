import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { asc, eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  extensionDecisions,
  extensionSettings,
} from "../../db/schema/control-plane/extensions";
import {
  listExtensions,
  setExtensionSettings,
  uninstallExtension,
} from "../../data/extensions/packages";
import type { SettingChange } from "../../data/extensions/settings";
import { listRemovedExtensionData } from "../../data/extensions/storage/removed";
import { TEAM_A, USER_1 } from "../../data/identity-test-helpers";
import type { UserError } from "../../i18n/user-error";
import {
  __resetDnsLookupForTest,
  __setDnsLookupForTest,
} from "../../outbound-url";
import { judge } from "../judge";
import { runWorker } from "../worker-run";
import { stopHost } from "./process";
import { asAdmin, install, probeDepx, seedInstance } from "./host-test-helpers";
import { openRun } from "../judge/run";

const TOKEN = "s3cret-token";
const manifest = {
  permissions: ["net.fetch.configurable: target", "ui.toast"],
  settings: {
    token: { type: "secret", label: "Token", required: true },
    greeting: { type: "string", label: "Greeting" },
    target: { type: "url", label: "Target" },
  },
  schedules: undefined,
};
const depx = probeDepx(manifest);

let db: TestDb;
let pg: PGlite;
let probe: string;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  stopHost();
  __resetDnsLookupForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  __setDnsLookupForTest(async () => [{ address: "93.184.216.34" }]);
  await seedInstance(db);
  probe = await install(depx, [{ name: "token", value: ` ${TOKEN}\n` }]);
});

const call = async (action: string, input: unknown, alone = false) => {
  const o = await runWorker(
    probe,
    { group: "functions", name: "call" },
    {
      trigger: alone ? "cron" : "ui",
      teamId: TEAM_A,
      userId: alone ? undefined : USER_1,
      input: { action, input },
    },
  );
  assert.ok(o.ok, JSON.stringify(o));
  return {
    ...(o.value as { ok: boolean; value?: unknown; code?: string }),
    toasts: o.toasts,
  };
};
const read = async (name: string) =>
  (await call("settings.read", { name })).value;
const set = (...settings: SettingChange[]) =>
  asAdmin(() => setExtensionSettings(probe, settings));
const refused = (key: string) => (e: UserError) => e.key === key;

test("a required setting must be filled in, and nothing is installed without it", async () => {
  const other = probeDepx({ ...manifest, slug: "other" });
  await assert.rejects(
    install(other),
    refused("instance.extensions.settingRequired"),
  );
  await assert.rejects(
    install(other, [{ name: "nope", value: "x" }]),
    refused("instance.extensions.settingUnknown"),
  );
  assert.equal((await asAdmin(() => listExtensions())).length, 1);
  await assert.rejects(
    set({ name: "token", value: "" }),
    refused("instance.extensions.settingRequired"),
  );
});

test("the worker reads a secret in clear; the admin only sees that it is set", async () => {
  assert.equal(await read("token"), TOKEN);
  assert.equal(await read("greeting"), null);
  assert.equal(
    (await call("settings.read", { name: "nope" })).code,
    "BAD_INPUT",
  );

  const { settings } = await set({ name: "greeting", value: "hi" });
  assert.deepEqual(
    settings.map((s) => [s.name, s.set, s.value, s.destination]),
    [
      ["token", true, null, false],
      ["greeting", true, "hi", false],
      ["target", false, null, true],
    ],
  );
  assert.equal(await read("greeting"), "hi");
  await set({ name: "greeting", value: null });
  assert.equal(await read("greeting"), null);

  const stored = await db.select().from(extensionSettings);
  const log = await db.select().from(extensionDecisions);
  assert.doesNotMatch(JSON.stringify([stored, log]), new RegExp(TOKEN));
  assert.deepEqual(
    log
      .filter((d) => d.action === "settings.write")
      .map((d) => [d.target, d.decision]),
    [
      ["token", "allow"],
      ["greeting", "allow"],
      ["greeting", "allow"],
    ],
  );
});

test("settings stay after an uninstall and come back, unless the admin deletes them", async () => {
  await asAdmin(() => uninstallExtension(probe));
  assert.deepEqual(
    (await asAdmin(() => listRemovedExtensionData())).map((d) => d.slug),
    ["probe"],
  );
  probe = await install(depx);
  assert.equal(await read("token"), TOKEN);

  // A version that calls it a plain text finds it empty: a secret is never shown.
  await asAdmin(() => uninstallExtension(probe));
  probe = await install(
    probeDepx({
      ...manifest,
      settings: {
        ...manifest.settings,
        token: { type: "string", label: "Token" },
      },
    }),
  );
  const [e] = await asAdmin(() => listExtensions());
  assert.deepEqual([e.settings[0].set, e.settings[0].value], [false, null]);

  await asAdmin(() => uninstallExtension(probe, { deleteData: true }));
  assert.equal((await db.select().from(extensionSettings)).length, 0);
  assert.deepEqual(await asAdmin(() => listRemovedExtensionData()), []);
});

test("an address is checked when it is set; a private one only passes ticked", async () => {
  for (const [value, key] of [
    ["not a url", "domains.address.invalidUrl"],
    ["http://px.example.com", "domains.address.scheme"],
    ["https://u:p@px.example.com", "domains.address.invalidUrl"],
    ["https://10.1.2.3:8006", "domains.address.internal"],
  ])
    await assert.rejects(set({ name: "target", value }), refused(key), value);
  const { settings } = await set({
    name: "target",
    value: "https://10.1.2.3:8006",
    allowPrivate: true,
  });
  assert.equal(settings[2].allowPrivate, true);

  const run = await openRun({
    installationId: probe,
    trigger: "cron",
    teamId: null,
    mainAction: "t",
  });
  const fetchTo = (target: string) =>
    judge(run, { action: "net.fetch", teamId: null, target });
  assert.equal((await fetchTo("https://10.1.2.3:8006/api/x")).privateToo, true);
  await assert.rejects(fetchTo("https://10.1.2.3/api"));
  await assert.rejects(fetchTo("https://10.1.2.4:8006/"));
});

test("a fetch goes only to the origin that was set, and never to this machine", async () => {
  const go = async (url: string) => (await call("net.fetch", { url })).code;
  assert.equal(await go("https://px.example.com/a"), "FORBIDDEN");
  await set({ name: "target", value: "https://px.example.com" });
  // Allowed, then stopped by the tests' own offline guard.
  assert.equal(await go("https://px.example.com/secret-path"), "UNAVAILABLE");
  await set({ name: "target", value: "https://127.0.0.1", allowPrivate: true });
  assert.equal(await go("https://127.0.0.1/"), "FORBIDDEN");

  const log = await db
    .select()
    .from(extensionDecisions)
    .where(eq(extensionDecisions.action, "net.fetch"))
    .orderBy(asc(extensionDecisions.seq));
  assert.deepEqual(
    log.map((d) => [d.decision, d.target]),
    [
      ["deny", "https://px.example.com"],
      ["allow", "https://px.example.com"],
      ["allow", "https://127.0.0.1"],
    ],
  );
});

test("a toast comes back with the click; alone there is nobody to show it to", async () => {
  const r = await call("ui.toast", { message: "Saved" });
  assert.deepEqual(r.toasts, [{ message: "Saved", kind: "info" }]);
  const alone = await call("ui.toast", { message: "Saved" }, true);
  assert.deepEqual([alone.code, alone.toasts], ["BAD_INPUT", undefined]);
});
