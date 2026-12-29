import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { GET } from "@/app/api/offline/route";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { nowIso } from "../../ids";
import {
  DEFAULT_BRAND,
  setCurrentBrand,
  __resetBrandForTest,
} from "../../branding/current";
import { seedIdentity, TEAM_A } from "../identity-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";

let db: TestDb;
let pg: PGlite;

const answer = (host: string) =>
  GET(new Request("http://deplo:3000/api/offline", { headers: { host } }));

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetBrandForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table membership_capabilities, memberships, users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: "u_1", teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db, "srv_1");
  await seedApp(db, { id: "prj_web", teamId: TEAM_A, slug: "web" });
  await db.insert(domainsTable).values({
    id: "dom_1",
    appId: "prj_web",
    name: "web.acme.com",
    status: "valid",
    isPrimary: true,
    ssl: true,
    createdAt: nowIso(),
  });
  await db
    .update(appsTable)
    .set({ previewBaseDomain: "previews.acme.com" })
    .where(eq(appsTable.id, "prj_web"));
});

test("an address an app serves says it is down, not that it does not exist", async () => {
  const res = await answer("web.acme.com");
  assert.equal(res.status, 503);
  assert.match(await res.text(), /not running/i);
});

test("the port a visitor connected on is not part of the hostname", async () => {
  assert.equal((await answer("WEB.acme.com:443")).status, 503);
});

test("a preview address is served here too, though no domain row holds it", async () => {
  assert.equal((await answer("web-pr-7.previews.acme.com")).status, 503);
  assert.equal((await answer("previews.acme.com")).status, 503);
  // Only a whole label matches: a name that merely ends the same way is not under the base.
  assert.equal((await answer("evilpreviews.acme.com")).status, 404);
});

test("an address nothing here claims still answers 404, and says so", async () => {
  const res = await answer("stranger.example.com");
  assert.equal(res.status, 404);
  const html = await res.text();
  assert.match(html, /Nothing is served here/i);
  // Drawn in the page itself: nothing else is served on this address.
  assert.match(html, /<main><svg /);
  assert.doesNotMatch(html, /<img|href=|url\(/);
});

test("the page of a stopped app tries again by itself, on plain HTTP when that is all it has", async () => {
  const refresh = async (host: string) =>
    (await (await answer(host)).text()).match(
      /http-equiv="refresh" (.*)>/,
    )?.[1];
  assert.equal(await refresh("web.acme.com"), 'content="15"');
  assert.equal(await refresh("stranger.example.com"), undefined);
  await db.update(domainsTable).set({ certProvider: "none" });
  assert.equal(
    await refresh("web.acme.com:443"),
    'content="15;url=http://web.acme.com/"',
  );
  // Cloudflare answers the visitor over https, whatever reaches the server.
  await db.update(domainsTable).set({ tunnel: true });
  assert.equal(await refresh("web.acme.com"), 'content="15"');
});

test("a visitor reads the page in their browser's language, English when it is not offered", async () => {
  const visit = (lang: string) =>
    GET(
      new Request("http://deplo:3000/api/offline", {
        headers: { host: "web.acme.com", "accept-language": lang },
      }),
    ).then((r) => r.text());
  assert.match(
    await visit("ja-JP,ja;q=0.9"),
    /<html lang="en">[\s\S]*This site is not running/,
  );
  assert.match(
    await visit("it-IT,it;q=0.9"),
    /<html lang="it">[\s\S]*Questo sito non è attivo/,
  );
});

// The whole visible page: one neutral sentence, with no name, no logo and no reason.
const UNAVAILABLE =
  /<main><h1>This service is temporarily unavailable\.<\/h1><\/main>/;

test("an address of a suspended team's App is neutral: one line, naming nobody", async () => {
  await db
    .update(teamsTable)
    .set({ suspendedAt: nowIso() })
    .where(eq(teamsTable.id, TEAM_A));
  for (const host of ["web.acme.com", "web-pr-7.previews.acme.com"]) {
    const res = await answer(host);
    assert.equal(res.status, 503);
    const html = await res.text();
    assert.match(html, UNAVAILABLE);
    assert.doesNotMatch(html, /Deplo|suspend|<img|<svg/i);
  }
  assert.equal((await answer("stranger.example.com")).status, 404);
});

test("an address of a suspended App is neutral too, its previews included", async () => {
  await db
    .update(appsTable)
    .set({ suspendedAt: nowIso() })
    .where(eq(appsTable.id, "prj_web"));
  for (const host of ["web.acme.com", "web-pr-7.previews.acme.com"]) {
    const res = await answer(host);
    assert.equal(res.status, 503);
    assert.match(await res.text(), UNAVAILABLE);
  }
});

test("a white-labelled instance names neither itself nor Deplo on a customer's address", async () => {
  for (const brand of [
    { ...DEFAULT_BRAND, name: "Acme Cloud" },
    { ...DEFAULT_BRAND, poweredBy: false },
  ]) {
    setCurrentBrand(brand);
    for (const host of ["web.acme.com", "stranger.example.com"]) {
      const html = await (await answer(host)).text();
      assert.match(html, /<p>[^<]+<\/p>/);
      assert.doesNotMatch(html, /Deplo|Acme Cloud/);
    }
  }
  __resetBrandForTest();
  setCurrentBrand(DEFAULT_BRAND);
  assert.match(await (await answer("web.acme.com")).text(), /open Deplo/);
  __resetBrandForTest();
});
