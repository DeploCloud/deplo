import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { domains as domainsTable } from "../db/schema/control-plane/domains";
import { eq } from "drizzle-orm";
import { runWithIdentity } from "../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "./identity-test-helpers";
import {
  seedServer,
  seedApp,
  TRUNCATE_PROJECT_GRAPH,
} from "./app-graph-test-helpers";
import {
  addDomain,
  updateDomain,
  removeDomain,
  listDomains,
} from "./domains/crud";
import {
  __setDnsResolve4ForTest,
  __resetDnsResolve4ForTest,
} from "./domains/dns-check";
import { setPrimaryDomain } from "./domains/primary-domain";
import { routableRoutes } from "./domains/routes";

const SERVER_IP = "10.0.0.1";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  __resetDnsResolve4ForTest();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  await seedApp(db, { id: "prj_1", status: "active" });
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
});

const asUser1 = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

const byName = async (name: string) =>
  (await asUser1(() => listDomains("prj_1"))).find((d) => d.name === name);

const productionUrl = async (): Promise<string | null> =>
  (
    await db
      .select({ url: appsTable.productionUrl })
      .from(appsTable)
      .where(eq(appsTable.id, "prj_1"))
  )[0].url;

test("adding a domain with www:toThis registers the counterpart as a redirect", async () => {
  await asUser1(() =>
    addDomain("prj_1", "example.com", {
      port: 3000,
      certProvider: "letsencrypt",
      www: "toThis",
    }),
  );
  const www = await byName("www.example.com");
  assert.ok(www, "the counterpart is added as a domain of the app");
  assert.equal(www.redirectTo, "example.com");
  assert.equal(
    www.primary,
    false,
    "a redirecting host is never the canonical one",
  );
  assert.equal(www.source, "redirect");
  assert.equal(www.certProvider, "letsencrypt");
  assert.equal(www.port, 3000, "same container port as the host it points at");
  assert.equal(www.status, "valid", "its own DNS is checked at write time");
});

test("the app's URL carries the path its primary answers on", async () => {
  await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000, pathPrefix: "/app" }),
  );
  assert.equal(await productionUrl(), "http://example.com/app");
});

test("the pair is derived, so re-saving the same config writes nothing new", async () => {
  const d = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000, www: "toThis" }),
  );
  await asUser1(() => updateDomain(d.id, { www: "toThis" }));
  const all = await asUser1(() => listDomains("prj_1"));
  assert.equal(all.length, 2, "no duplicate companion");
});

test("pairing an app's only domain leaves the canonical host primary", async () => {
  await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000, www: "toThis" }),
  );
  assert.equal((await byName("example.com"))!.primary, true);
  assert.equal(await productionUrl(), "http://example.com");
});

test("www:toCounterpart makes www serve and moves primary (and the URL) with it", async () => {
  const d = await asUser1(() =>
    addDomain("prj_1", "example.com", {
      port: 3000,
      certProvider: "letsencrypt",
    }),
  );
  await asUser1(() => updateDomain(d.id, { www: "toCounterpart" }));

  const apex = await byName("example.com");
  const www = await byName("www.example.com");
  assert.equal(apex!.redirectTo, "www.example.com", "the apex now redirects");
  assert.equal(www!.redirectTo, null, "the www host serves the app");
  assert.equal(www!.primary, true);
  assert.equal(apex!.primary, false);
  assert.equal(await productionUrl(), "https://www.example.com");
});

test("flipping a pair back turns the redirect around without losing a hostname", async () => {
  const d = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000, www: "toThis" }),
  );
  await asUser1(() => updateDomain(d.id, { www: "toCounterpart" }));
  assert.equal((await byName("example.com"))!.redirectTo, "www.example.com");
  assert.equal((await byName("www.example.com"))!.redirectTo, null);

  await asUser1(() => updateDomain(d.id, { www: "toThis" }));
  assert.equal((await byName("example.com"))!.redirectTo, null);
  assert.equal((await byName("www.example.com"))!.redirectTo, "example.com");
  assert.equal((await asUser1(() => listDomains("prj_1"))).length, 2);
  assert.equal((await byName("example.com"))!.primary, true);
  assert.equal(await productionUrl(), "http://example.com");
});

test("pairing leaves an unrelated primary domain alone", async () => {
  await asUser1(() => addDomain("prj_1", "first.example.io", { port: 3000 }));
  const second = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000 }),
  );
  await asUser1(() => updateDomain(second.id, { www: "toCounterpart" }));
  assert.equal((await byName("first.example.io"))!.primary, true);
  assert.equal((await byName("www.example.com"))!.primary, false);
});

test("www:none removes a companion Deplo generated", async () => {
  const d = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000, www: "toThis" }),
  );
  await asUser1(() => updateDomain(d.id, { www: "none" }));
  assert.equal(await byName("www.example.com"), undefined);
  assert.equal((await asUser1(() => listDomains("prj_1"))).length, 1);
});

test("www:none only UN-redirects a hostname the user added themselves", async () => {
  const apex = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000 }),
  );
  await asUser1(() => addDomain("prj_1", "www.example.com", { port: 3000 }));
  await asUser1(() => updateDomain(apex.id, { www: "toThis" }));
  assert.equal((await byName("www.example.com"))!.redirectTo, "example.com");

  await asUser1(() => updateDomain(apex.id, { www: "none" }));
  const www = await byName("www.example.com");
  assert.ok(www, "a domain somebody typed is never deleted by a dropdown");
  assert.equal(www.redirectTo, null, "it goes back to serving the app");
});

test("removing the canonical host takes its generated companion with it", async () => {
  const d = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000, www: "toThis" }),
  );
  await asUser1(() => removeDomain(d.id));
  assert.deepEqual(await asUser1(() => listDomains("prj_1")), []);
  assert.equal(await productionUrl(), null);
});

test("removing the canonical host frees a user's own hostname instead of deleting it", async () => {
  const apex = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000 }),
  );
  await asUser1(() => addDomain("prj_1", "www.example.com", { port: 3000 }));
  await asUser1(() => updateDomain(apex.id, { www: "toThis" }));
  await asUser1(() => removeDomain(apex.id));

  const www = await byName("www.example.com");
  assert.ok(www);
  assert.equal(
    www.redirectTo,
    null,
    "it stops pointing at a hostname that is gone",
  );
  assert.equal(www.primary, true, "and inherits the canonical role");
  assert.equal(await productionUrl(), "http://www.example.com");
});

test("a redirecting hostname can't be made primary", async () => {
  const d = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000, www: "toThis" }),
  );
  const www = await byName("www.example.com");
  await assert.rejects(
    () => asUser1(() => setPrimaryDomain(www!.id)),
    /redirects to example\.com/,
  );
  assert.equal((await byName("example.com"))!.primary, true);
  assert.ok(d.id);
});

test("a hostname with no www variant refuses the pairing", async () => {
  const d = await asUser1(() =>
    addDomain("prj_1", "api.internal.example.com", { port: 3000 }),
  );
  await assert.rejects(
    () => asUser1(() => updateDomain(d.id, { www: "toThis" })),
    /no www variant/,
  );
});

test("a path-routed domain refuses the pairing (a 301 answers for a whole host)", async () => {
  await asUser1(() => addDomain("prj_1", "example.com", { port: 3000 }));
  const api = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 8080, pathPrefix: "/api" }),
  );
  await assert.rejects(
    () => asUser1(() => updateDomain(api.id, { www: "toThis" })),
    /path/,
  );
});

test("a hostname another app already routes is refused, not stolen", async () => {
  await seedApp(db, { id: "prj_2", slug: "other", status: "active" });
  await asUser1(() => addDomain("prj_2", "www.example.com", { port: 3000 }));
  const d = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000 }),
  );
  await assert.rejects(
    () => asUser1(() => updateDomain(d.id, { www: "toThis" })),
    /already routed by another app/,
  );
});

test("the redirect route carries the CANONICAL host's scheme, not its own", async () => {
  const d = await asUser1(() =>
    addDomain("prj_1", "example.com", {
      port: 3000,
      certProvider: "letsencrypt",
      www: "toThis",
    }),
  );
  const routes = await routableRoutes("prj_1");
  const www = routes.find((r) => r.name === "www.example.com");
  assert.ok(www, "the www host is routed (its DNS points here)");
  assert.equal(www.redirectTo, "https://example.com");
  assert.equal(
    routes.find((r) => r.name === "example.com")!.redirectTo,
    "",
    "the canonical host serves the app",
  );
  await asUser1(() => updateDomain(d.id, { certProvider: "none" }));
  const after = await routableRoutes("prj_1");
  assert.equal(
    after.find((r) => r.name === "www.example.com")!.redirectTo,
    "http://example.com",
  );
});

test("renaming the canonical host carries the pair with it", async () => {
  const d = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000, www: "toThis" }),
  );
  await asUser1(() => updateDomain(d.id, { name: "example.org" }));
  const all = await asUser1(() => listDomains("prj_1"));
  assert.equal(all.length, 2);
  const www = all.find((x) => x.redirectTo);
  assert.equal(
    www!.name,
    "www.example.org",
    "the generated companion follows the hostname it exists for",
  );
  assert.equal(www!.redirectTo, "example.org");
});

test("a save that leaves the Cloudflare switch alone keeps a drifted domain routed", async () => {
  const d = await asUser1(() =>
    addDomain("prj_1", "example.com", {
      port: 3000,
      certProvider: "letsencrypt",
    }),
  );
  await db
    .update(domainsTable)
    .set({ status: "misconfigured" })
    .where(eq(domainsTable.id, d.id));

  await asUser1(() => updateDomain(d.id, { port: 8080, proxied: false }));

  const routes = await routableRoutes("prj_1");
  assert.deepEqual(
    routes.map((r) => [r.name, r.port]),
    [["example.com", 8080]],
  );
});

test("a path route that goes leaves its hostname's www redirect in place", async () => {
  await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000, www: "toThis" }),
  );
  const api = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 4000, pathPrefix: "/api" }),
  );
  const target = async () => (await byName("www.example.com"))?.redirectTo;

  await asUser1(() => updateDomain(api.id, { name: "api.example.com" }));
  assert.equal(await target(), "example.com", "the path moved to another host");

  await asUser1(() => updateDomain(api.id, { name: "example.com" }));
  await asUser1(() => removeDomain(api.id));
  assert.equal(await target(), "example.com", "the path was removed");
});

test("a pairing that is refused leaves nothing behind", async () => {
  await seedApp(db, { id: "prj_2", slug: "other", status: "active" });
  await asUser1(() => addDomain("prj_2", "www.example.com", { port: 3000 }));

  await assert.rejects(
    () =>
      asUser1(() =>
        addDomain("prj_1", "example.com", { port: 3000, www: "toThis" }),
      ),
    /already routed by another app/,
  );
  assert.equal(await byName("example.com"), undefined, "nothing was added");

  const d = await asUser1(() =>
    addDomain("prj_1", "old.com", { port: 3000, www: "toThis" }),
  );
  await assert.rejects(
    () =>
      asUser1(() => updateDomain(d.id, { name: "example.com", www: "toThis" })),
    /already routed by another app/,
  );
  assert.equal(
    (await byName("www.old.com"))?.redirectTo,
    "old.com",
    "the old name and its pair stay",
  );
});

test("a path route on www does not hide the hostname's redirect", async () => {
  const d = await asUser1(() =>
    addDomain("prj_1", "example.com", { port: 3000 }),
  );
  await asUser1(() =>
    addDomain("prj_1", "www.example.com", { port: 4000, pathPrefix: "/api" }),
  );
  await asUser1(() => addDomain("prj_1", "www.example.com", { port: 3000 }));
  const targets = async () =>
    (await asUser1(() => listDomains("prj_1")))
      .filter((x) => x.name === "www.example.com")
      .map((x) => [x.pathPrefix ?? "", x.redirectTo])
      .sort();

  await asUser1(() => updateDomain(d.id, { www: "toThis" }));
  assert.deepEqual(await targets(), [
    ["", "example.com"],
    ["/api", null],
  ]);

  await asUser1(() => updateDomain(d.id, { www: "none" }));
  assert.deepEqual(await targets(), [
    ["", null],
    ["/api", null],
  ]);
});
