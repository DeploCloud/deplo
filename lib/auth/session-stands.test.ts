import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeBrowser } from "./browser-test-helpers";
import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { session as sessionTable } from "../db/schema/auth";
import { users } from "../db/schema/control-plane/identity";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { getCurrentUser } from "./current-user";
import { login } from "./sign-in";
import { GET } from "@/app/api/session/route";

let db: TestDb;
let pg: PGlite;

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
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
});

const signedIn = (browser: ReturnType<typeof makeBrowser>) =>
  browser.visit(async () => (await (await GET()).json()).signedIn);

async function open() {
  const browser = makeBrowser();
  const res = await browser.visit(() =>
    login(`${USER_1}@example.io`, "password1"),
  );
  assert.ok(res.ok, "fixture: the password sign-in works");
  return browser;
}

test("an open page learns its session was ended elsewhere", async () => {
  const browser = await open();
  assert.equal(await signedIn(browser), true);
  await db.delete(sessionTable).where(eq(sessionTable.userId, USER_1));
  assert.equal(await signedIn(browser), false);
});

test("an answer about an ended session never touches the cookie", async () => {
  const browser = await open();
  const cookies = new Map(browser.jar);
  await db.delete(sessionTable).where(eq(sessionTable.userId, USER_1));
  // It may land after the browser was given a new session, and would sign that one out.
  assert.equal(await signedIn(browser), false);
  assert.equal(await browser.visit(() => getCurrentUser()), null);
  assert.deepEqual(browser.jar, cookies);
});

test("a suspended person is signed out, and a browser with no cookie too", async () => {
  const browser = await open();
  await db.update(users).set({ suspended: true }).where(eq(users.id, USER_1));
  assert.equal(await signedIn(browser), false);
  assert.equal(await signedIn(makeBrowser()), false);
});

test("asking never prolongs the session", async () => {
  const browser = await open();
  const soon = new Date(Date.now() + 60 * 60 * 1000);
  await db.update(sessionTable).set({ expiresAt: soon });
  assert.equal(await signedIn(browser), true);
  const [row] = await db.select().from(sessionTable);
  assert.equal(row.expiresAt.getTime(), soon.getTime());
});

test("a database that cannot answer is an error, never signed out", async () => {
  const browser = await open();
  await pg.exec(`alter table session rename to session_away`);
  try {
    await assert.rejects(signedIn(browser));
  } finally {
    await pg.exec(`alter table session_away rename to session`);
  }
});
