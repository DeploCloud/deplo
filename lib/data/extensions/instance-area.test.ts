import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";

import RootPage from "@/app/page";

import { runWithIdentity } from "../../auth/request-context";
import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { memberships } from "../../db/schema/control-plane/access-control";
import {
  extensionInstallations,
  extensionUserGrants,
} from "../../db/schema/control-plane/extensions";
import { users } from "../../db/schema/control-plane/identity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { verifyContextToken } from "../../extensions/context-token";
import { packDepx } from "../../extensions/depx-test-helpers";
import { install, probeWorker } from "../../extensions/host/host-test-helpers";
import { stopHost } from "../../extensions/host/process";
import { nowIso } from "../../ids";
import { writeProfileAtBoot } from "../origin/profile";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import {
  getExtensionPage,
  getInstancePage,
  instanceAreaLock,
  instanceHome,
  listExtensionPages,
  listInstancePages,
} from "./pages";

import { POST as call } from "@/app/api/extensions/[id]/call/route";
import { POST as renew } from "@/app/api/extensions/[id]/token/route";

const STAFF = "user_staff";
const CUSTOMER = "user_customer";
const SESSION = "sess_1";

const WORKER = `
export const functions = {
  "desk.look": () => "seen",
  "desk.team": () => "team",
};
`;

const deskDepx = (slug: string, over: Record<string, unknown> = {}) =>
  packDepx(
    {
      slug,
      name: "Desk",
      permissions: [],
      user_permissions: [
        {
          name: `ext.${slug}.look`,
          label: "Look",
          reach: "instance",
          defaults: { owner: false, member: false, viewer: false },
        },
        {
          name: `ext.${slug}.team`,
          label: "Team",
          reach: "team",
          defaults: { owner: true, member: true, viewer: true },
        },
      ],
      actions: {
        "desk.look": `ext.${slug}.look`,
        "desk.team": `ext.${slug}.team`,
      },
      ui: {
        entry: "dist/index.mjs",
        pages: [
          { path: "/", title: "Overview", area: "instance" },
          { path: "/customers", title: "Customers", area: "instance" },
          { path: "/mine", title: "Mine" },
        ],
      },
      worker: probeWorker(5_000),
      ...over,
    },
    WORKER,
    { "dist/index.mjs": "document.body.textContent = 'hi';\n" },
  );

let db: TestDb;
let pg: PGlite;
let desk: string;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  stopHost();
  __resetTestDb();
  await pg.close();
});

async function seed(profile: "standard" | "origin") {
  await writeProfileAtBoot(profile);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
      { id: STAFF, teamId: TEAM_A, role: "viewer", isInstanceAdmin: false },
      { id: CUSTOMER, teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
    ],
  });
  // The provider's staff need no team of their own.
  await db.delete(memberships).where(eq(memberships.userId, STAFF));
  await db.update(instanceSettings).set({
    extensionsEnabled: true,
    canaryReleases: true,
    devMode: true,
    updatedAt: nowIso(),
  });
  await twoFactor(USER_1);
  desk = await install(deskDepx("desk"));
}

beforeEach(async () => {
  process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-area-"));
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("deplo.instance-profile")
  ];
  await truncateAll(pg);
  await seed("standard");
});

const twoFactor = (id: string, on = true) =>
  db.update(users).set({ twoFactorEnabled: on }).where(eq(users.id, id));

const grant = (permission: string, userId = STAFF) =>
  db
    .insert(extensionUserGrants)
    .values({ userId, permission, grantedAt: nowIso() });

// The staff member's own request names no team: whoever reads one throws.
const TEAMS: Record<string, string> = { [USER_1]: TEAM_A, [CUSTOMER]: TEAM_B };
const as = <T>(userId: string, fn: () => Promise<T>) =>
  runWithIdentity(
    { userId, teamId: TEAMS[userId] ?? "", sessionId: SESSION },
    fn,
  );

const params = <T>(p: T) => ({ params: Promise.resolve(p) });
const tokenOf = async (userId: string, area = "?area=instance", id = desk) =>
  as(userId, async () => {
    const res = await renew(
      new NextRequest(`https://deplo.test/api/extensions/${id}/token${area}`, {
        method: "POST",
      }),
      params({ id }),
    );
    return res.ok ? ((await res.json()).token as string) : res.status;
  });
const run = (userId: string, token: unknown, fn: string) =>
  as(userId, async () => {
    const res = await call(
      new NextRequest(`https://deplo.test/api/extensions/${desk}/call`, {
        method: "POST",
        body: JSON.stringify({ token, fn }),
      }),
      params({ id: desk }),
    );
    return { status: res.status, body: await res.json() };
  });
const area = (userId: string) =>
  as(userId, async () =>
    (await listInstancePages("en")).flatMap((e) => e.pages.map((p) => p.href)),
  );
const page = (userId: string, slug = "desk", path = "/customers") =>
  as(userId, async () => (await getInstancePage(slug, path, "en"))?.page.title);

test("an instance page opens for a grant holder in no team", async () => {
  await grant("ext.desk.look");
  assert.deepEqual(await area(STAFF), [
    "/extensions/desk",
    "/extensions/desk/customers",
  ]);
  assert.equal(await page(STAFF), "Customers");
  const token = await tokenOf(STAFF);
  assert.equal(verifyContextToken(token)?.teamId, null);
  assert.deepEqual(await run(STAFF, token, "desk.look"), {
    status: 200,
    body: { ok: true, value: "seen" },
  });
  // A function of the team stays shut to a page that is in none.
  assert.equal((await run(STAFF, token, "desk.team")).status, 403);
});

test("an instance admin opens it with no permission of their own", async () => {
  assert.equal(await page(USER_1), "Customers");
  const token = await tokenOf(USER_1);
  assert.equal(verifyContextToken(token)?.teamId, null);
  assert.equal((await run(USER_1, token, "desk.look")).status, 200);
});

test("a grant of another extension does not open it", async () => {
  await install(deskDepx("other"));
  await grant("ext.other.look");
  assert.deepEqual(await area(STAFF), [
    "/extensions/other",
    "/extensions/other/customers",
  ]);
  assert.equal(await page(STAFF), undefined);
  assert.equal(await tokenOf(STAFF), 403);
});

test("a customer gets no entry, no page and no token", async () => {
  assert.deepEqual(await area(CUSTOMER), []);
  assert.equal(await page(CUSTOMER), undefined);
  // The team token their own pages get is refused on an instance function.
  assert.equal(await tokenOf(CUSTOMER), 403);
  const own = await tokenOf(CUSTOMER, "");
  assert.equal(verifyContextToken(own)?.teamId, TEAM_B);
  assert.equal((await run(CUSTOMER, own, "desk.look")).status, 403);
  assert.equal((await run(CUSTOMER, own, "desk.team")).status, 200);
});

test("losing the grant closes the area at once", async () => {
  await grant("ext.desk.look");
  const token = await tokenOf(STAFF);
  await db.delete(extensionUserGrants);
  assert.equal(await page(STAFF), undefined);
  assert.equal(await tokenOf(STAFF), 403);
  assert.equal((await run(STAFF, token, "desk.look")).status, 403);
});

test("an instance page is not in the team's sidebar, nor a team page in the area", async () => {
  const [mine] = await as(CUSTOMER, () => listExtensionPages("en"));
  assert.deepEqual(
    mine.pages.map((p) => p.path),
    ["/mine"],
  );
  assert.equal(
    await as(USER_1, () => getExtensionPage("desk", "/customers", "en")),
    null,
  );
  assert.equal(await page(USER_1, "desk", "/mine"), undefined);
  assert.equal(await page(USER_1, "desk", "/missing"), undefined);
});

test("an extension with only instance pages is not in any team's sidebar", async () => {
  await install(
    deskDepx("staffonly", {
      ui: {
        entry: "dist/index.mjs",
        pages: [{ path: "/", title: "Overview", area: "instance" }],
      },
    }),
  );
  const slugs = (await as(USER_1, () => listExtensionPages("en"))).map(
    (e) => e.slug,
  );
  assert.deepEqual(slugs, ["desk"]);
});

test("a temporary password locks the area", async () => {
  await grant("ext.desk.look");
  await db
    .update(users)
    .set({ mustChangePassword: true })
    .where(eq(users.id, STAFF));
  assert.equal(await instanceAreaLock(STAFF), "password");
  assert.equal(await page(STAFF), undefined);
  assert.equal(await tokenOf(STAFF), 403);
});

test("with beta features off there is no area", async () => {
  await db.update(instanceSettings).set({ extensionsEnabled: false });
  assert.deepEqual(await area(USER_1), []);
  assert.equal(await tokenOf(USER_1), 403);
});

test("standard: / leads where it led", async () => {
  await grant("ext.desk.look");
  await fromProfile();
  for (const id of [STAFF, USER_1, CUSTOMER])
    assert.equal(await as(id, instanceHome), null, id);
  assert.equal(await instanceAreaLock(STAFF), null);
});

async function fromProfile() {
  const [row] = await db
    .select({ manifest: extensionInstallations.manifest })
    .from(extensionInstallations)
    .where(eq(extensionInstallations.id, desk));
  await db
    .update(extensionInstallations)
    .set({
      origin: "profile",
      signedBy: "production",
      manifest: { ...(row.manifest as object), profile: "origin" },
    })
    .where(eq(extensionInstallations.id, desk));
}

async function withOrigin() {
  delete (globalThis as Record<symbol, unknown>)[
    Symbol.for("deplo.instance-profile")
  ];
  await truncateAll(pg);
  await seed("origin");
  await grant("ext.desk.look");
}

test("Origin: a grant holder lands on the area, a customer on their team", async () => {
  await withOrigin();
  await twoFactor(STAFF);
  // Only the profile's own extension takes the landing.
  assert.equal(await as(STAFF, instanceHome), null);
  await fromProfile();
  assert.equal(await as(STAFF, instanceHome), "/extensions/desk");
  assert.equal(await as(USER_1, instanceHome), "/extensions/desk");
  assert.equal(await as(CUSTOMER, instanceHome), null);
  const open = (query: Record<string, string>) =>
    as(USER_1, () =>
      RootPage({
        params: Promise.resolve({}),
        searchParams: Promise.resolve(query),
      }).then(
        () => "",
        (e: { digest?: string }) => e.digest!.split(";")[2],
      ),
    );
  assert.equal(await open({}), "/extensions/desk");
  assert.match(
    (await open({ project: "prc_1" }))!,
    /\?project=prc_1$/,
    "an old link still opens what it names",
  );
});

test("Origin: a grant holder without 2FA gets the lock, not the page", async () => {
  await withOrigin();
  assert.equal(await instanceAreaLock(STAFF), "twoFactor");
  assert.equal(await page(STAFF), undefined);
  assert.equal(await tokenOf(STAFF), 403);
  // The entry stays: it is the way to the lock that turns the second factor on.
  assert.equal((await area(STAFF)).length, 2);
  await twoFactor(STAFF);
  assert.equal(await instanceAreaLock(STAFF), null);
  assert.equal(await page(STAFF), "Customers");
  assert.equal(await instanceAreaLock(CUSTOMER), null);
});

test("Origin: a click stops as soon as the second factor goes", async () => {
  await withOrigin();
  await fromProfile();
  await twoFactor(STAFF);
  const token = await tokenOf(STAFF);
  assert.equal((await run(STAFF, token, "desk.look")).status, 200);
  await twoFactor(STAFF, false);
  assert.equal((await run(STAFF, token, "desk.look")).status, 403);
});
