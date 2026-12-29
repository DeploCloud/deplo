import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { NextRequest } from "next/server";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { users } from "../../db/schema/control-plane/identity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { activities } from "../../db/schema/control-plane/activity";
import { extensionInstallations } from "../../db/schema/control-plane/extensions";
import { UserError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import {
  packDepx,
  signedDepx,
  UPTIME,
  zipDepx,
} from "../../extensions/depx-test-helpers";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { listInstallations } from "./installations";
import {
  STAGED_TTL_MS,
  configuresExtensions,
  installExtension,
  listExtensions,
  stageExtensionPackage,
  uninstallExtension,
  updateExtension,
  type StagedPackage,
} from "./packages";
import { listBetaFeatures, setBetaFeature } from "../beta-features/settings";

import { POST } from "@/app/api/extensions/packages/route";

const MEMBER = "user_member";
let db: TestDb;
let pg: PGlite;
let dataDir: string;
const good = packDepx();

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "deplo-ext-"));
  process.env.DEPLO_DATA_DIR = dataDir;
  await truncateAll(pg);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: MEMBER, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
    ],
  });
  await switchOn(true);
});

// The only Deplo that takes an upload.
const DEVELOPER = { canaryReleases: true, devMode: true };

async function switchOn(on: boolean) {
  await db
    .insert(instanceSettings)
    .values({
      id: "default",
      extensionsEnabled: on,
      ...DEVELOPER,
      updatedAt: nowIso(),
    })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { extensionsEnabled: on },
    });
}

const asAdmin = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

function upload(bytes: Uint8Array, userId = USER_1) {
  const form = new FormData();
  form.append("package", new Blob([new Uint8Array(bytes)]), "uptime.depx");
  return runWithIdentity({ userId, teamId: TEAM_A }, () =>
    POST(
      new NextRequest("https://deplo.test/api/extensions/packages", {
        method: "POST",
        body: form,
      }),
    ),
  );
}

async function staged(bytes: Uint8Array = good): Promise<StagedPackage> {
  const res = await upload(bytes);
  assert.equal(res.status, 200, await res.clone().text());
  return res.json();
}

const stagedDirs = () =>
  existsSync(join(dataDir, "extensions/staged"))
    ? readdirSync(join(dataDir, "extensions/staged"))
    : [];

test("only an instance admin uploads a package", async () => {
  const res = await upload(good, MEMBER);
  assert.equal(res.status, 403);
  assert.deepEqual(stagedDirs(), []);
  const { stagedId } = await staged();
  await assert.rejects(
    runWithIdentity({ userId: MEMBER, teamId: TEAM_A }, () =>
      installExtension(stagedId),
    ),
    (e: unknown) =>
      e instanceof UserError && e.key === "access.instanceAdminOnly",
  );
});

test("with beta features off the upload is refused", async () => {
  await switchOn(false);
  const res = await upload(good);
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /Extensions is a beta feature/);
  await assert.rejects(
    asAdmin(() => listExtensions()),
    /beta/,
  );
});

test("out of developer mode nothing is uploaded, installed or updated, and what is installed stays", async () => {
  await asAdmin(async () => installExtension((await staged()).stagedId));
  const { stagedId } = await staged(packDepx({ version: "1.1.0" }));
  await db.update(instanceSettings).set({ devMode: false });
  const res = await upload(good);
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /only in developer mode/);
  const refused = (e: unknown) =>
    e instanceof UserError && e.key === "instance.extensions.developerOnly";
  await assert.rejects(
    asAdmin(() => installExtension(stagedId)),
    refused,
  );
  await assert.rejects(
    asAdmin(() => updateExtension(stagedId, "1.0.0")),
    refused,
  );
  const [kept] = await asAdmin(() => listExtensions());
  assert.deepEqual([kept.version, kept.status], ["1.0.0", "active"]);
  // Its switch is still listed, or nobody could see why it is on.
  assert.equal((await asAdmin(() => listBetaFeatures())).length, 1);
  assert.equal(await asAdmin(configuresExtensions), true);
  await asAdmin(() => uninstallExtension(kept.id));
  assert.equal(await asAdmin(configuresExtensions), false, "nothing to show");
  await asAdmin(() => setBetaFeature("extensions", false));
  assert.deepEqual(await asAdmin(() => listBetaFeatures()), []);
  await assert.rejects(
    asAdmin(() => setBetaFeature("extensions", true)),
    refused,
  );
});

test("a body over the package limit is refused before it is read whole", async () => {
  let pulled = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(c) {
      pulled += 1;
      c.enqueue(new Uint8Array(1024 * 1024));
    },
  });
  const res = await asAdmin(() =>
    POST(
      new NextRequest("https://deplo.test/api/extensions/packages", {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=x" },
        body: endless,
        duplex: "half",
      } as ConstructorParameters<typeof NextRequest>[1]),
    ),
  );
  assert.equal(res.status, 413);
  assert.equal((await res.json()).check, "size");
  assert.ok(pulled < 10, `read ${pulled} MB`);
  assert.deepEqual(stagedDirs(), []);
});

test("a package that fails a check answers with the check and why", async () => {
  const res = await upload(
    packDepx({
      compat: { apiVersion: "v1", deploMin: "99.0.0", deploMax: null },
    }),
  );
  assert.equal(res.status, 422);
  const body = await res.json();
  assert.equal(body.check, "manifest");
  assert.match(body.message, /needs Deplo 99\.0\.0 or later/);

  const junk = await upload(new TextEncoder().encode("not a zip"));
  assert.equal(junk.status, 422);
  assert.ok((await junk.json()).check);
  assert.deepEqual(stagedDirs(), []);
});

test("check 6: static/ refuses other types, lying bytes and active SVGs", async () => {
  for (const [files, path] of [
    [{ "static/page.html": "<p>hi</p>" }, /"static\/page\.html" is not a PNG/],
    [{ "static/icon.png": "<svg/>" }, /"static\/icon\.png" is not really PNG/],
    [
      { "static/logo.svg": "<svg onload='alert(1)'/>" },
      /"static\/logo\.svg" is an SVG with an event handler/,
    ],
  ] as const) {
    // `pack` runs check 6 too, so the package is zipped by hand.
    const res = await upload(
      zipDepx({
        "manifest.json": JSON.stringify(UPTIME),
        "worker/index.mjs": "export default {};\n",
        ...files,
      }),
    );
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.check, "static");
    assert.match(body.message, path);
  }
  assert.deepEqual(stagedDirs(), []);
});

test("a good package is staged, unverified, and described from its manifest", async () => {
  const s = await staged();
  assert.match(s.stagedId, /^stg_/);
  assert.deepEqual(
    { ...s, stagedId: "" },
    {
      stagedId: "",
      slug: "uptime",
      name: "Uptime",
      version: "1.0.0",
      description: "Checks that apps answer.",
      author: { name: "Acme Labs", url: "https://acme.example" },
      verified: false,
      permissions: ["apps.list", "storage.write"],
      userPermissions: [],
      settingLabels: {},
      settings: [],
      webhooks: [],
      update: null,
    },
  );
  assert.ok(
    existsSync(join(dataDir, "extensions/staged", s.stagedId, "package.depx")),
  );
});

test("install unpacks the package, lists it, and records it in Activity", async () => {
  const s = await staged();
  const installed = await asAdmin(() => installExtension(s.stagedId));
  const dir = join(dataDir, "extensions", installed.id);
  assert.ok(existsSync(join(dir, "manifest.json")));
  assert.ok(existsSync(join(dir, "worker/index.mjs")));
  assert.ok(existsSync(join(dir, "package.depx")));
  assert.deepEqual(stagedDirs(), []);

  const list = await asAdmin(() => listExtensions());
  assert.deepEqual(
    list.map((e) => [e.id, e.slug, e.name, e.status, e.verified]),
    [[installed.id, "uptime", "Uptime", "active", false]],
  );
  const entries = await db.select().from(activities);
  assert.deepEqual(
    entries.map((a) => [a.messageKey, a.teamId]),
    [["instance.extensionInstalled", null]],
    "an instance event, in no team",
  );

  // A staged package installs once.
  await assert.rejects(
    asAdmin(() => installExtension(s.stagedId)),
    (e) => e instanceof UserError && e.key === "instance.extensions.notStaged",
  );
});

test("a second upload of an installed slug in the same version is refused by name", async () => {
  await asAdmin(async () => installExtension((await staged()).stagedId));
  const res = await upload(good);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), {
    check: "manifest",
    message:
      "Uptime 1.0.0 is installed, and 1.0.0 is not newer. To go back to an earlier version, uninstall it first: its data is kept.",
  });
});

test("an install a crash cut short is finished by uploading the package again", async () => {
  const cut = await asAdmin(async () =>
    installExtension((await staged()).stagedId),
  );
  await db.update(extensionInstallations).set({
    updatedAt: null,
    // Its cron failed every minute with no files to run.
    pausedUntil: new Date(Date.now() + 3600_000).toISOString(),
    pauses: 3,
  });
  assert.equal((await upload(good)).status, 409, "whole: its files are there");
  rmSync(join(dataDir, "extensions", cut.id), { recursive: true });

  const again = await staged();
  assert.equal(again.update, null, "asked as an install");
  const done = await asAdmin(() => installExtension(again.stagedId));
  assert.equal(done.id, cut.id);
  assert.ok(existsSync(join(dataDir, "extensions", cut.id, "manifest.json")));
  const [row, ...others] = await db.select().from(extensionInstallations);
  assert.deepEqual(others, []);
  assert.ok(row.updatedAt);
  assert.deepEqual([row.pausedUntil, row.pauses], [null, 0]);
  assert.equal((await upload(good)).status, 409);
});

test("while one is installed, the Extensions beta feature stays on", async () => {
  await asAdmin(async () => installExtension((await staged()).stagedId));
  const [ext] = await asAdmin(() => listBetaFeatures());
  assert.deepEqual([ext.key, ext.inUse], ["extensions", 1]);
  await assert.rejects(
    asAdmin(() => setBetaFeature("extensions", false)),
    /Uninstall every extension/,
  );
});

test("uninstall deletes the files and keeps the row, marked removed", async () => {
  const installed = await asAdmin(async () =>
    installExtension((await staged()).stagedId),
  );
  await asAdmin(() => uninstallExtension(installed.id));
  assert.ok(!existsSync(join(dataDir, "extensions", installed.id)));
  assert.deepEqual(await asAdmin(() => listExtensions()), []);
  const rows = await asAdmin(() => listInstallations({ removed: true }));
  assert.deepEqual(
    rows.map((r) => [r.id, r.status]),
    [[installed.id, "removed"]],
  );
  const keys = (await db.select().from(activities)).map((a) => a.messageKey);
  assert.ok(keys.includes("instance.extensionUninstalled"));
  // Uninstalled, the same slug uploads again.
  assert.equal((await upload(good)).status, 200);
});

test("a staged package expires after an hour and the next upload sweeps it", async () => {
  const s = await staged();
  const old = new Date(Date.now() - STAGED_TTL_MS - 60_000);
  utimesSync(join(dataDir, "extensions/staged", s.stagedId), old, old);
  await assert.rejects(
    asAdmin(() => installExtension(s.stagedId)),
    (e) => e instanceof UserError && e.key === "instance.extensions.notStaged",
  );
  assert.deepEqual(stagedDirs(), []);

  const second = await staged();
  utimesSync(join(dataDir, "extensions/staged", second.stagedId), old, old);
  const third = await staged();
  assert.deepEqual(stagedDirs(), [third.stagedId]);
});

test("a staged id that is not one Deplo wrote is refused", async () => {
  await assert.rejects(
    asAdmin(() => installExtension("../../etc")),
    (e) => e instanceof UserError && e.key === "instance.extensions.notStaged",
  );
});

test("an upload with a profile is refused, signed or not", async () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  const profile = { slug: "hosting", name: "Hosting", profile: "hosting" };
  for (const zip of [packDepx(profile), signedDepx(privateKey, profile)]) {
    const res = await upload(zip);
    assert.equal(res.status, 422);
    const { check, message } = await res.json();
    assert.equal(check, "manifest");
    assert.match(message, /^Hosting is made for hosting providers/);
  }
  assert.deepEqual(stagedDirs(), []);
  // Nor from a file put in the staged folder by hand: the install checks again.
  const { stagedId } = await staged();
  writeFileSync(
    join(dataDir, "extensions/staged", stagedId, "package.depx"),
    signedDepx(privateKey, profile),
  );
  await assert.rejects(
    asAdmin(() => installExtension(stagedId)),
    (e: unknown) =>
      e instanceof UserError && e.key === "instance.extensions.profileOnly",
  );
  assert.deepEqual(await asAdmin(() => listInstallations()), []);
});

test("an upload is recorded as one, with no signer, even when it is signed", async () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  const s = await staged(signedDepx(privateKey));
  assert.equal(s.verified, false);
  const installed = await asAdmin(() => installExtension(s.stagedId));
  assert.equal(installed.verified, false);
  const [row] = await asAdmin(() => listInstallations());
  assert.deepEqual([row.origin, row.signedBy], ["upload", null]);
});

test("an upload cannot install over the profile's extension", async () => {
  const s = await staged();
  await db.insert(extensionInstallations).values({
    id: "ext_profile",
    slug: "uptime",
    version: "0.1.0",
    manifest: { ...UPTIME, name: "Hosting" },
    origin: "profile",
    signedBy: "production",
    installedAt: nowIso(),
  });
  await assert.rejects(
    asAdmin(() => installExtension(s.stagedId)),
    (e: unknown) =>
      e instanceof UserError && e.key === "instance.extensions.profileOwned",
  );
});

test("a row written before the origin existed reads as an unsigned upload, and a profile's one must be signed", async () => {
  const at = nowIso();
  await db.execute(
    sql`insert into extension_installations (id, slug, version, manifest, installed_at) values ('ext_old', 'old', '1.0.0', '{}', ${at})`,
  );
  const [row] = await asAdmin(() => listInstallations());
  assert.deepEqual([row.origin, row.signedBy], ["upload", null]);
  await assert.rejects(
    db.execute(
      sql`update extension_installations set origin = 'profile' where id = 'ext_old'`,
    ),
  );
});

test("a hosting Deplo takes no upload under its own extension's slug; a standard one does", async () => {
  const PROFILE = Symbol.for("deplo.instance-profile");
  const slot = globalThis as Record<symbol, unknown>;
  const mine = packDepx({ slug: "hosting", name: "Mine", version: "99.0.0" });
  const reserved = (e: unknown) =>
    e instanceof UserError && e.key === "instance.extensions.slugReserved";
  try {
    slot[PROFILE] = "standard";
    const { stagedId } = await staged(mine);
    slot[PROFILE] = "hosting";
    // A hosting Deplo's staff need a second factor.
    await db.update(users).set({ twoFactorEnabled: true });
    const refused = await asAdmin(() => stageExtensionPackage(mine));
    assert.ok(!refused.ok);
    assert.equal(
      refused.message,
      "The slug hosting belongs to the extension that comes with this hosting Deplo. Give yours another slug in its manifest.",
    );
    // Staged before, refused all the same.
    await assert.rejects(
      asAdmin(() => installExtension(stagedId)),
      reserved,
    );
    assert.ok((await asAdmin(() => stageExtensionPackage(good))).ok);
    assert.deepEqual(await asAdmin(() => listInstallations()), []);
    slot[PROFILE] = "standard";
    await asAdmin(() => installExtension(stagedId));
  } finally {
    delete slot[PROFILE];
  }
});
