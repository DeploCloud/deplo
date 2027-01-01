import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { checkPackage, signPackage } from "@deplocloud/sdk/package";
import type { PGlite } from "@electric-sql/pglite";
import { and, eq, like, sql } from "drizzle-orm";

import { runWithIdentity } from "../auth/request-context";
import {
  extensionDestinations,
  extensionInstallations,
  extensionSettings,
  extensionUserGrants,
} from "../db/schema/control-plane/extensions";
import {
  membershipCapabilities,
  memberships,
  teamRoleCapabilities,
  teamRoles,
} from "../db/schema/control-plane/access-control";
import { activities } from "../db/schema/control-plane/activity";
import { users } from "../db/schema/control-plane/identity";
import {
  githubCache,
  instanceSettings,
} from "../db/schema/control-plane/instance";
import { __resetTestDb, __setTestDb, getDb } from "../db/client";
import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import {
  installExtension,
  listExtensions,
  setExtensionSettings,
  stageExtensionPackage,
  uninstallExtension,
  updateExtension,
  updateProfileExtension,
} from "../data/extensions/packages";
import { installChecked, updateChecked } from "../data/extensions/install";
import { registerInstallation } from "../data/extensions/installations";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { ensureTeamRoles } from "../data/roles/builtin-roles";
import { UserError } from "../i18n/user-error";
import { nowIso } from "../ids";
import { packDepx, UPTIME, zipDepx } from "./depx-test-helpers";
import { installationDir, unpackInto } from "./files";
import {
  __resetProfileExtensionForTest,
  reconcileProfileExtension,
} from "./preinstall";
import { fakeReleases } from "./releases-test-helpers";
import { __setSigningForTest } from "./signing-keys";

const PROFILE = Symbol.for("deplo.instance-profile");
const profileIs = (p: "hosting" | "standard") => {
  (globalThis as Record<symbol, unknown>)[PROFILE] = p;
};

const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    privateKey,
    pem: publicKey.export({ type: "spki", format: "pem" }) as string,
  };
};
const production = pair();

const table = (columns: Record<string, unknown>) =>
  JSON.stringify({
    tables: {
      customers: {
        columns: { id: { type: "text" }, ...columns },
        primaryKey: ["id"],
      },
    },
  });
const NAME = { name: { type: "text", nullable: true } };

const pkg = (
  version: string,
  over: Record<string, unknown> = {},
  columns: Record<string, unknown> = NAME,
) =>
  packDepx(
    {
      slug: "hosting",
      name: "Hosting",
      version,
      profile: "hosting",
      permissions: ["storage.read", "storage.write"],
      settings: { note: { type: "string", label: "Note" } },
      ...over,
    },
    `export const functions = { version: () => ${JSON.stringify(version)} };\n`,
    { "db/schema.json": table(columns) },
  );

let db: TestDb;
let pg: PGlite;
let github: ReturnType<typeof fakeReleases>;
let dataDir: string;
const quiet = { error: console.error, warn: console.warn };
let logged: string[];

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  await db.execute(sql`drop schema if exists ext_hosting cascade`);
  github = fakeReleases();
  __resetProfileExtensionForTest();
  dataDir = mkdtempSync(join(tmpdir(), "deplo-ext-"));
  process.env.DEPLO_DATA_DIR = dataDir;
  await db.insert(instanceSettings).values({
    id: "default",
    extensionsEnabled: true,
    canaryReleases: true,
    devMode: true,
    updatedAt: nowIso(),
  });
  profileIs("hosting");
  __setSigningForTest({ productionKey: production.pem, devBuild: false });
  logged = [];
  console.error = console.warn = (...a: unknown[]) =>
    void logged.push(a.join(" "));
});

afterEach(() => {
  Object.assign(console, quiet);
  __setSigningForTest();
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  github.restore();
  rmSync(dataDir, { recursive: true, force: true });
});

const ship = async (
  zip: Uint8Array,
  key: KeyObject | undefined = production.privateKey,
  prerelease = false,
) => {
  const read = checkPackage(zip, { deploVersion: null });
  const version = read.ok ? read.manifest.version : "2.0.0";
  github.publish(version, zip, { key, prerelease });
  await db.delete(githubCache);
};
const publishAs = async (version: string, zip: Uint8Array) => {
  github.publish(version, zip, {});
  await db.delete(githubCache);
};
/** What every start and every tick does: sets right what is missing. */
const boot = () => reconcileProfileExtension();
/** What the night does: also takes a newer version. */
const night = (prereleases = false) =>
  reconcileProfileExtension({ newest: true, prereleases });
const rows = () => db.select().from(extensionInstallations);
const worker = (id: string) =>
  readFileSync(join(installationDir(id), "worker/index.mjs"), "utf8");
const said = async () =>
  (await db.select().from(activities).orderBy(activities.seq)).map((a) => [
    a.messageKey,
    a.message,
  ]);
const asAdmin = async <T>(fn: () => Promise<T>) => {
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  // A hosting Deplo's staff need a second factor.
  await db.update(users).set({ twoFactorEnabled: true });
  return runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
};
const withKey = (key: string) => (e: unknown) =>
  e instanceof UserError && e.key === key;

test("standard profile: nothing is installed, and GitHub is not asked", async () => {
  await ship(pkg("1.0.0"));
  profileIs("standard");
  assert.equal(await boot(), "skipped");
  assert.equal(await night(), "skipped");
  assert.deepEqual(await rows(), []);
  assert.deepEqual(github.asked(), []);
});

test("with beta features off nothing is installed", async () => {
  await ship(pkg("1.0.0"));
  await db.update(instanceSettings).set({ extensionsEnabled: false });
  assert.equal(await boot(), "skipped");
  assert.deepEqual(await rows(), []);
});

test("hosting: with GitHub not answering the Activity says so once, and the next tick installs it", async () => {
  await ship(pkg("1.0.0"));
  github.state.down = true;
  assert.equal(await boot(), "failed");
  assert.equal(await boot(), "failed");
  assert.deepEqual(
    (await said()).map(([key]) => key),
    ["instance.extensionNotSetUp"],
  );
  github.state.down = false;
  assert.equal(await boot(), "installed");
});

test("hosting: a missing extension is installed, signed, with no person, and once", async () => {
  await ship(pkg("1.0.0"));
  assert.equal(await boot(), "installed");
  const [row] = await rows();
  assert.deepEqual(
    [row.slug, row.origin, row.signedBy, row.verified, row.installedBy],
    ["hosting", "profile", "production", true, null],
  );
  assert.match(worker(row.id), /1\.0\.0/);
  await db.execute(sql`insert into ext_hosting.customers (id) values ('c1')`);
  assert.equal(await boot(), "current");
  assert.equal((await rows()).length, 1);
  assert.deepEqual(
    (await said()).map(([key]) => key),
    ["instance.extensionInstalled"],
  );
});

test("a higher version updates, keeps storage and settings, and says what it adds", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  const [{ id }] = await rows();
  await db.execute(
    sql`insert into ext_hosting.customers (id, name) values ('c1', 'Anna')`,
  );
  await asAdmin(() => setExtensionSettings(id, [{ name: "note", value: "x" }]));
  await ship(
    pkg(
      "1.1.0",
      { permissions: ["storage.read", "storage.write", "teams.suspend"] },
      { ...NAME, email: { type: "text", nullable: true } },
    ),
  );
  assert.equal(await night(), "updated");
  const [row, ...others] = await rows();
  assert.equal(others.length, 0);
  assert.deepEqual([row.id, row.version, row.origin], [id, "1.1.0", "profile"]);
  assert.match(worker(id), /1\.1\.0/);
  const kept = await db.execute(
    sql`select id, name, email from ext_hosting.customers`,
  );
  assert.deepEqual(kept.rows, [{ id: "c1", name: "Anna", email: null }]);
  assert.equal((await db.select().from(extensionSettings)).length, 1);
  assert.deepEqual((await said()).at(-1), [
    "instance.extensionUpdatedAdding",
    "Updated the Hosting extension from 1.0.0 to 1.1.0. It can now also use: teams.suspend",
  ]);
});

test("a start leaves one that works alone, and asks GitHub nothing", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  await ship(pkg("1.1.0"));
  const before = github.asked().length;
  assert.equal(await boot(), "current");
  assert.equal(github.asked().length, before);
  assert.equal((await rows())[0].version, "1.0.0");
});

test("releases with nothing above the installed one change nothing, and download nothing", async () => {
  await ship(pkg("1.1.0"));
  await boot();
  github.published.clear();
  await ship(pkg("1.0.0"));
  const before = github.downloads().length;
  assert.equal(await night(), "current");
  assert.equal(github.downloads().length, before);
  const [row] = await rows();
  assert.equal(row.version, "1.1.0");
  assert.match(worker(row.id), /1\.1\.0/);
});

test("GitHub not answering at night leaves a working one as it is, and is no news", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  await db.delete(githubCache);
  github.state.down = true;
  assert.equal(await night(), "current");
  assert.deepEqual(
    (await said()).map(([key]) => key),
    ["instance.extensionInstalled"],
  );
});

test("a version this Deplo cannot run is passed over for the newest it can, and downloaded once", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  await ship(pkg("1.1.0"));
  await ship(
    pkg("2.0.0", {
      compat: { apiVersion: "v1", deploMin: "99.0.0", deploMax: null },
    }),
  );
  assert.equal(await night(), "updated");
  assert.equal((await rows())[0].version, "1.1.0");
  assert.equal(await night(), "current");
  assert.deepEqual(github.downloads(), ["1.0.0", "2.0.0", "1.1.0"]);
});

test("a version that asks for what this Deplo has never heard of is passed over too", async () => {
  await ship(pkg("1.0.0"));
  await publishAs(
    "2.0.0",
    zipDepx({
      "manifest.json": JSON.stringify({
        ...UPTIME,
        slug: "hosting",
        version: "2.0.0",
        profile: "hosting",
        permissions: ["events.subscribe: moon.landed"],
      }),
      "worker/index.mjs": "export default {};\n",
    }),
  );
  assert.equal(await boot(), "installed");
  assert.equal((await rows())[0].version, "1.0.0");
  assert.equal(await night(), "current");
  assert.deepEqual(github.downloads(), ["2.0.0", "1.0.0"]);
});

test("one this Deplo stopped is replaced by a version it can run, at once", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  await db.update(extensionInstallations).set({ status: "incompatible" });
  assert.equal(await boot(), "current", "nothing newer yet");
  await ship(pkg("1.1.0"));
  assert.equal(await boot(), "updated");
  const [row] = await rows();
  assert.deepEqual([row.version, row.status], ["1.1.0", "active"]);
});

test("a pre-release is only for a Deplo that takes them", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  await ship(pkg("1.1.0-rc.1"), production.privateKey, true);
  assert.equal(await night(false), "current");
  assert.equal(await night(true), "updated");
  assert.equal((await rows())[0].version, "1.1.0-rc.1");
});

test("an old package published again under a higher version is refused", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  github.publish("3.0.0", pkg("0.9.0"), { key: production.privateKey });
  await db.delete(githubCache);
  assert.equal(await night(), "failed");
  assert.equal((await rows())[0].version, "1.0.0");
  assert.match((await said()).at(-1)![1]!, /3\.0\.0 holds hosting 0\.9\.0/);
});

test("one signed for development stays on a test build until a release, and never on a release", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  await db.update(extensionInstallations).set({ signedBy: "development" });
  __setSigningForTest({ productionKey: production.pem, devBuild: true });
  assert.equal(await boot(), "current");
  __setSigningForTest({ productionKey: production.pem, devBuild: false });
  assert.equal(await boot(), "updated");
  const [row, ...others] = await rows();
  assert.equal(others.length, 0);
  assert.deepEqual([row.version, row.signedBy], ["1.0.0", "production"]);
});

test("the admin's own check installs a newer one under their name, and says why it cannot", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  await asAdmin(async () => {
    assert.equal((await updateProfileExtension()).version, "1.0.0");
    await ship(pkg("1.1.0-rc.1"), production.privateKey, true);
    assert.equal((await updateProfileExtension()).version, "1.1.0-rc.1");
    await db.delete(githubCache);
    github.state.down = true;
    await assert.rejects(
      updateProfileExtension(),
      withKey("instance.extensions.notUpdated"),
    );
    profileIs("standard");
    await assert.rejects(
      updateProfileExtension(),
      withKey("teams.hostingOnly"),
    );
  });
  await assert.rejects(updateProfileExtension());
  const [update] = await db
    .select()
    .from(activities)
    .where(eq(activities.messageKey, "instance.extensionUpdated"));
  assert.notEqual(update!.actor, "Deplo");
});

for (const [why, broken] of [
  ["a signature by another key", () => ship(pkg("2.0.0"), pair().privateKey)],
  ["no signature", () => publishAs("2.0.0", pkg("2.0.0"))],
  [
    "a file that is no package",
    () => publishAs("2.0.0", new TextEncoder().encode("not a zip")),
  ],
  ["a storage change that drops data", () => ship(pkg("2.0.0", {}, {}))],
] as const)
  test(`a package that fails leaves the old version and the panel up: ${why}`, async () => {
    await ship(pkg("1.0.0"));
    await boot();
    await broken();
    assert.equal(await night(), "failed");
    const [row, ...others] = await rows();
    assert.equal(others.length, 0);
    assert.deepEqual([row.version, row.status], ["1.0.0", "active"]);
    assert.match(worker(row.id), /1\.0\.0/);
    assert.equal(
      (await said()).at(-1)?.[0],
      "instance.extensionNotSetUp",
      "the Activity says it",
    );
  });

test("a first install that fails leaves nothing live, and the next boot tries again", async () => {
  await db.execute(sql`create schema ext_hosting`);
  await db.execute(
    sql`create table ext_hosting.customers (id integer primary key)`,
  );
  await ship(pkg("1.0.0"));
  assert.equal(await boot(), "failed");
  assert.deepEqual(
    (await rows()).map((r) => r.status),
    ["removed"],
  );
  await db.execute(sql`drop schema ext_hosting cascade`);
  assert.equal(await boot(), "installed");
});

test("even a database that does not answer never stops the boot", async () => {
  __resetTestDb();
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  try {
    assert.equal(await boot(), "failed");
  } finally {
    __setTestDb(db);
  }
  profileIs("hosting");
  await ship(pkg("1.0.0"));
  assert.equal(await boot(), "installed", "the next one goes on as usual");
});

test("two boots finishing one install: the one that fails leaves the other's in place", async () => {
  const zip = signPackage(pkg("1.0.0"), production.privateKey);
  const checked = checkPackage(zip, {
    deploVersion: null,
    publicKey: production.pem,
  });
  assert.ok(checked.ok);
  const by = {
    origin: "profile",
    signedBy: "production",
    userId: null,
    actor: "Deplo",
  } as const;
  const row = await registerInstallation({
    manifest: checked.manifest,
    verified: true,
    ...by,
  });
  const unwritable = new Map([
    ...checked.contents,
    ["../out", new Uint8Array()] as const,
  ]);
  const [failed, done] = await Promise.allSettled([
    installChecked(zip, { ...checked, contents: unwritable }, [], by, row),
    installChecked(zip, checked, [], by, row),
  ]);
  assert.deepEqual([failed.status, done.status], ["rejected", "fulfilled"]);
  assert.equal((await rows())[0].status, "active");
  assert.match(worker(row.id), /1\.0\.0/);
});

test("two panels on one update: the second finds it done", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  await ship(pkg("1.1.0"));
  const zip = signPackage(pkg("1.1.0"), production.privateKey);
  const checked = checkPackage(zip, {
    deploVersion: null,
    publicKey: production.pem,
  });
  assert.ok(checked.ok);
  // The other panel updates it right after this one read the old version.
  const query = pg.query;
  let other: { version: string } | undefined;
  pg.query = (async (...args: Parameters<typeof query>) => {
    const answer = await query.apply(pg, args);
    if (args[0].includes('from "extension_installations"')) {
      pg.query = query;
      other = await updateChecked(zip, checked, "1.0.0", {
        origin: "profile",
        signedBy: "production",
        userId: null,
        actor: "Deplo",
      });
    }
    return answer;
  }) as typeof query;
  try {
    assert.equal(await night(), "current");
  } finally {
    pg.query = query;
  }
  assert.equal(other?.version, "1.1.0");
  assert.deepEqual(
    (await said()).map(([key]) => key),
    ["instance.extensionInstalled", "instance.extensionUpdated"],
  );
});

test("missing files on disk are unpacked again", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  const [{ id }] = await rows();
  rmSync(installationDir(id), { recursive: true });
  await db.execute(sql`drop schema ext_hosting cascade`);
  assert.equal(await boot(), "updated");
  assert.match(worker(id), /1\.0\.0/);
  await db.execute(sql`insert into ext_hosting.customers (id) values ('c1')`);
  assert.equal(await boot(), "current");
  assert.deepEqual(
    (await said()).map(([key]) => key),
    ["instance.extensionInstalled"],
    "a repair is not news",
  );
});

test("the profile's extension cannot be uninstalled, and its settings stay the admin's", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  const [{ id }] = await rows();
  await asAdmin(async () => {
    await assert.rejects(
      uninstallExtension(id, { deleteData: true }),
      withKey("instance.extensions.profileOwned"),
    );
    const [e] = await listExtensions();
    assert.deepEqual(
      [e.origin, e.signedBy, e.verified, e.status],
      ["profile", "production", true, "active"],
    );
    const saved = await setExtensionSettings(id, [
      { name: "note", value: "hi" },
    ]);
    assert.equal(saved.settings[0].value, "hi");
  });
  assert.match(worker(id), /1\.0\.0/);
});

test("an uploaded extension installs, updates and uninstalls as before", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  await asAdmin(async () => {
    const stage = async (version: string) => {
      const r = await stageExtensionPackage(packDepx({ version }));
      assert.ok(r.ok, r.ok ? "" : r.message);
      return r.staged;
    };
    const one = await installExtension((await stage("1.0.0")).stagedId);
    assert.deepEqual([one.origin, one.signedBy], ["upload", null]);
    const next = await stage("1.1.0");
    const two = await updateExtension(next.stagedId, "1.0.0");
    assert.deepEqual([two.id, two.version], [one.id, "1.1.0"]);
    assert.equal(two.origin, "upload");
    await uninstallExtension(one.id);
    assert.deepEqual(
      (await listExtensions()).map((e) => e.slug),
      ["hosting"],
    );
  });
  const [row] = await db
    .select()
    .from(extensionInstallations)
    .where(eq(extensionInstallations.slug, "uptime"));
  assert.deepEqual([row.status, row.installedBy], ["removed", USER_1]);
});

const USE = "ext.hosting.use";
const STAFF = "ext.hosting.staff";
const perm = (name: string, member: boolean, reach = "team") => ({
  name,
  label: name,
  reach,
  defaults: { owner: reach === "team", member, viewer: false },
});
const withUse = { user_permissions: [perm(USE, true)], actions: { a: USE } };

/** Owner USER_1 and a member, both holding their built-in role. */
async function seedTeam() {
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: "user_m", teamId: TEAM_A, role: "member" },
    ],
  });
  await db.update(users).set({ twoFactorEnabled: true });
  await ensureTeamRoles(getDb(), TEAM_A);
}
const roleGrants = async () =>
  (
    await db
      .select({
        role: teamRoles.builtinKey,
        name: teamRoleCapabilities.capability,
      })
      .from(teamRoleCapabilities)
      .innerJoin(teamRoles, eq(teamRoles.id, teamRoleCapabilities.roleId))
      .where(like(teamRoleCapabilities.capability, "ext.%"))
  )
    .map((r) => `${r.role} ${r.name}`)
    .sort();
const memberGrants = async () =>
  (
    await db
      .select({
        user: memberships.userId,
        name: membershipCapabilities.capability,
      })
      .from(membershipCapabilities)
      .innerJoin(
        memberships,
        eq(memberships.id, membershipCapabilities.membershipId),
      )
      .where(like(membershipCapabilities.capability, "ext.%"))
  )
    .map((r) => `${r.user} ${r.name}`)
    .sort();

for (const [when, version, unpacked] of [
  ["before its files", "1.0.0", false],
  ["after its files, before the commit", "1.0.0", true],
  ["by a higher version, since withdrawn", "1.1.0", true],
] as const)
  test(`a first install cut short ends as an install: ${when}`, async () => {
    await seedTeam();
    // What a process killed there leaves: the row alone, the rest was one transaction.
    const cut = pkg(version, withUse);
    const checked = checkPackage(cut, { deploVersion: null });
    assert.ok(checked.ok);
    const { id } = await registerInstallation({
      manifest: checked.manifest,
      verified: true,
      origin: "profile",
      signedBy: "production",
      userId: null,
    });
    if (unpacked) await unpackInto(installationDir(id), cut, checked.contents);

    await ship(pkg("1.0.0", withUse));
    assert.equal(await boot(), "installed");
    const [row, ...others] = await rows();
    assert.equal(others.length, 0);
    assert.deepEqual([row.id, row.version], [id, "1.0.0"]);
    assert.match(worker(id), /1\.0\.0/);
    await db.execute(sql`insert into ext_hosting.customers (id) values ('c1')`);
    assert.deepEqual(await roleGrants(), [`member ${USE}`, `owner ${USE}`]);
    assert.deepEqual(await memberGrants(), [
      `${USER_1} ${USE}`,
      `user_m ${USE}`,
    ]);
    assert.equal(await boot(), "current");
    assert.deepEqual(
      (await said()).map(([key]) => key),
      ["instance.extensionInstalled"],
      "said once",
    );
  });

/** An uploaded `hosting`, as one put here before this Deplo refused it, with all it can be given. */
async function uploaded(version: string) {
  await seedTeam();
  profileIs("standard");
  const id = await runWithIdentity(
    { userId: USER_1, teamId: TEAM_A },
    async () => {
      const r = await stageExtensionPackage(
        pkg(version, {
          name: "Copy",
          profile: undefined,
          user_permissions: [perm(USE, true), perm(STAFF, false, "instance")],
          actions: { a: USE, b: STAFF },
        }),
      );
      assert.ok(r.ok, r.ok ? "" : r.message);
      return (
        await installExtension(r.staged.stagedId, [
          { name: "note", value: "theirs" },
        ])
      ).id;
    },
  );
  await db.insert(extensionDestinations).values({
    slug: "hosting",
    origin: "https://theirs.example.com",
    approvedBy: USER_1,
    approvedAt: nowIso(),
  });
  await db
    .insert(extensionUserGrants)
    .values({ userId: "user_m", permission: STAFF, grantedAt: nowIso() });
  // The admin took it away from members: the signed one starts from its own defaults.
  const mine = await db
    .select({ id: teamRoles.id })
    .from(teamRoles)
    .where(eq(teamRoles.builtinKey, "member"));
  await db
    .delete(teamRoleCapabilities)
    .where(
      and(
        eq(teamRoleCapabilities.roleId, mine[0].id),
        eq(teamRoleCapabilities.capability, USE),
      ),
    );
  profileIs("hosting");
  return id;
}

const signed = {
  user_permissions: [perm(USE, true), perm(STAFF, false, "instance")],
  actions: { a: USE, b: STAFF },
};

async function nothingOfTheUpload() {
  assert.deepEqual(await db.select().from(extensionSettings), []);
  assert.deepEqual(await db.select().from(extensionDestinations), []);
  assert.deepEqual(await db.select().from(extensionUserGrants), []);
  assert.deepEqual(await roleGrants(), [`member ${USE}`, `owner ${USE}`]);
  assert.deepEqual(await memberGrants(), [`${USER_1} ${USE}`, `user_m ${USE}`]);
}

test("an upload replaced by the profile's extension passes it no setting and no permission", async () => {
  const id = await uploaded("0.9.0");
  await ship(pkg("1.0.0", signed));
  assert.equal(await boot(), "updated");
  const [row, ...others] = await rows();
  assert.equal(others.length, 0);
  assert.deepEqual(
    [row.id, row.version, row.origin, row.signedBy],
    [id, "1.0.0", "profile", "production"],
  );
  await nothingOfTheUpload();
});

test("an uninstalled upload leaves the profile's extension no setting either", async () => {
  const id = await uploaded("0.9.0");
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    uninstallExtension(id),
  );
  assert.equal((await db.select().from(extensionSettings)).length, 1, "kept");
  await ship(pkg("1.0.0", signed));
  assert.equal(await boot(), "installed");
  await nothingOfTheUpload();
});

for (const version of ["1.0.0", "99.0.0"])
  test(`an upload in version ${version} gives way to the release 1.0.0, and the Activity says so`, async () => {
    await uploaded(version);
    await ship(pkg("1.0.0", signed));
    assert.equal(await boot(), "updated");
    const [row, ...others] = await rows();
    assert.equal(others.length, 0);
    assert.deepEqual([row.version, row.origin], ["1.0.0", "profile"]);
    assert.match(worker(row.id), /1\.0\.0/);
    assert.deepEqual((await said()).at(-1), [
      "instance.extensionUploadReplaced",
      `Replaced the uploaded Copy extension ${version} with Hosting 1.0.0, signed by DeploCloud. Its settings and permissions start over.`,
    ]);
    assert.equal(await boot(), "current");
  });

test("a higher version signed with a key no longer valid gives way to the release, settings kept", async () => {
  await ship(pkg("1.0.0"));
  await boot();
  const [{ id }] = await rows();
  await asAdmin(() => setExtensionSettings(id, [{ name: "note", value: "x" }]));
  await db.update(extensionInstallations).set({
    version: "1.1.0",
    manifest: sql`jsonb_set(manifest, '{version}', '"1.1.0"')`,
    signedBy: "development",
  });
  assert.equal(await boot(), "updated");
  const [row] = await rows();
  assert.deepEqual(
    [row.id, row.version, row.signedBy],
    [id, "1.0.0", "production"],
  );
  assert.match(worker(id), /1\.0\.0/);
  assert.equal((await db.select().from(extensionSettings)).length, 1);
  assert.deepEqual((await said()).at(-1), [
    "instance.extensionSignerReplaced",
    "Replaced the Hosting extension 1.1.0 with 1.0.0: Deplo does not accept the signature of 1.1.0.",
  ]);
});

test("a release that would drop what the untrusted version keeps leaves it, and the Activity says why", async () => {
  await uploaded("99.0.0");
  await db.execute(sql`alter table ext_hosting.customers add column more text`);
  await ship(pkg("1.0.0", signed));
  assert.equal(await boot(), "failed");
  const [row] = await rows();
  assert.deepEqual([row.version, row.origin], ["99.0.0", "upload"]);
  assert.equal((await db.select().from(extensionSettings)).length, 1);
  assert.equal((await said()).at(-1)?.[0], "instance.extensionNotSetUp");
});
