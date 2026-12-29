import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { runWithIdentity } from "../../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import {
  seedServer,
  seedApp,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import {
  addImportedDomains,
  applyImportedRoute,
  dismissImportedDomains,
  type ImportedRoute,
} from "./imported-routes";

let db: TestDb;
let pg: PGlite;

const IP = "10.0.0.1";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  await seedApp(db, {
    id: "prj_web",
    slug: "web",
    source: "compose",
    compose: "services:\n  web:\n    image: nginx\n  api:\n    image: api\n",
  });
});

const route = (over: Partial<ImportedRoute> = {}): ImportedRoute => ({
  sourceHost: "web-abc.sslip.io",
  port: 3000,
  pathPrefix: "",
  stripPrefix: false,
  certProvider: "none",
  entrypoint: "web",
  service: null,
  ...over,
});

const rows = () =>
  db.select().from(domainsTable).where(eq(domainsTable.appId, "prj_web"));

test("each source host is re-hosted once, keeping its whole route", async () => {
  const landed = await addImportedDomains(
    "prj_web",
    [
      route({ sourceHost: "web-abc.sslip.io", port: 3000, service: "web" }),
      route({
        sourceHost: "api-abc.sslip.io",
        port: 8080,
        service: "api",
        pathPrefix: "/api",
        stripPrefix: true,
        certProvider: "letsencrypt",
        entrypoint: "websecure",
      }),
    ],
    { slug: "web", ip: IP },
  );

  assert.equal(landed.size, 2, "two source addresses, two new ones");
  const all = await rows();
  assert.equal(all.length, 2);
  for (const d of all) {
    assert.match(
      d.name,
      /\.deplo\.site$/,
      "Deplo mints its own temporary address",
    );
    assert.equal(
      d.status,
      "valid",
      "a generated host resolves here by construction",
    );
    assert.equal(d.isPrimary, false);
    assert.equal(
      d.securityHeaders,
      false,
      "an imported app answers as it did where it came from",
    );
  }
  const api = all.find((d) => d.importedFrom === "api-abc.sslip.io")!;
  assert.match(api.name, /^web-api-/);
  assert.equal(api.port, 8080);
  assert.equal(api.service, "api");
  assert.equal(api.pathPrefix, "/api");
  assert.equal(api.stripPrefix, true);
  assert.equal(api.certProvider, "letsencrypt");
  assert.equal(api.ssl, true);
});

test("two routes on the same source host share one new address", async () => {
  await addImportedDomains(
    "prj_web",
    [
      route({ sourceHost: "web-abc.sslip.io", pathPrefix: "", port: 3000 }),
      route({ sourceHost: "web-abc.sslip.io", pathPrefix: "/api", port: 8080 }),
    ],
    { slug: "web", ip: IP },
  );
  const all = await rows();
  assert.equal(all.length, 2);
  assert.equal(
    new Set(all.map((d) => d.name)).size,
    1,
    "one hostname, two rows",
  );
  assert.deepEqual(all.map((d) => d.pathPrefix ?? "").sort(), ["", "/api"]);
});

test("a row whose source host already landed joins that address", async () => {
  const seed = new Map([["web-abc.sslip.io", "web-existing-0a000001.nip.io"]]);
  await db.insert(domainsTable).values({
    id: "dom_primary",
    appId: "prj_web",
    name: "web-existing-0a000001.nip.io",
    status: "valid",
    isPrimary: true,
    redirectTo: null,
    ssl: false,
    source: "auto",
    port: 3000,
    entrypoint: "web",
    certProvider: "none",
    pathPrefix: null,
    stripPrefix: null,
    service: null,
    importedFrom: "web-abc.sslip.io",
    createdAt: "2026-01-01T00:00:00.000Z",
  });

  await addImportedDomains(
    "prj_web",
    [route({ sourceHost: "web-abc.sslip.io", pathPrefix: "/api", port: 8080 })],
    { slug: "web", ip: IP, seed },
  );
  const all = await rows();
  assert.equal(all.length, 2);
  assert.equal(
    new Set(all.map((d) => d.name)).size,
    1,
    "no second address minted",
  );
});

test("re-running writes nothing the second time", async () => {
  const routes = [route({ sourceHost: "web-abc.sslip.io" })];
  const first = await addImportedDomains("prj_web", routes, {
    slug: "web",
    ip: IP,
  });
  const seed = new Map(first);
  await addImportedDomains("prj_web", routes, { slug: "web", ip: IP, seed });
  assert.equal((await rows()).length, 1);
});

test("dismissing clears the provenance and keeps the addresses", async () => {
  await addImportedDomains("prj_web", [route()], { slug: "web", ip: IP });
  const before = await rows();
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    dismissImportedDomains("prj_web"),
  );
  const after = await rows();
  assert.deepEqual(
    after.map((d) => d.importedFrom),
    [null],
  );
  assert.deepEqual(
    after.map((d) => d.name),
    before.map((d) => d.name),
  );
});

test("an imported path is stored canonical, backtick and all", async () => {
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    addImportedDomains(
      "prj_web",
      [
        route({
          pathPrefix: "api`) || Host(`victim.example.com",
          stripPrefix: true,
        }),
      ],
      { slug: "web", ip: IP },
    ),
  );
  const [row] = await rows();
  assert.equal(row.pathPrefix, "/api) || Host(victim.example.com");
});

test("a service the stack does not declare is dropped, never stored", async () => {
  await addImportedDomains(
    "prj_web",
    [
      route({ sourceHost: "a.sslip.io", service: "__proto__" }),
      route({ sourceHost: "b.sslip.io", service: "constructor" }),
      route({ sourceHost: "c.sslip.io", service: "worker" }),
    ],
    { slug: "web", ip: IP },
  );
  const all = await rows();
  assert.equal(all.length, 3);
  assert.deepEqual(
    all.map((d) => d.service),
    [null, null, null],
  );

  await applyImportedRoute(
    "prj_web",
    all[0].id,
    route({ sourceHost: "a.sslip.io", service: "__proto__" }),
  );
  const [row] = await db
    .select()
    .from(domainsTable)
    .where(eq(domainsTable.id, all[0].id));
  assert.equal(row.service, null);
});

test("a temporary address recreated on a public server always gets a certificate", async () => {
  await addImportedDomains(
    "prj_web",
    [
      route({ sourceHost: "a.sslip.io", certProvider: "none" }),
      route({ sourceHost: "b.sslip.io", certProvider: "custom" }),
    ],
    { slug: "web", ip: "203.0.113.7" },
  );
  const all = await rows();
  assert.equal(all.length, 2);
  for (const d of all) {
    assert.equal(d.certProvider, "letsencrypt", d.importedFrom!);
    assert.equal(d.entrypoint, "websecure");
    assert.equal(d.ssl, true);
  }

  await db.insert(domainsTable).values({
    id: "dom_auto",
    appId: "prj_web",
    name: "web-keen-puma-cb007107.deplo.site",
    status: "valid",
    isPrimary: true,
    redirectTo: null,
    ssl: false,
    source: "auto",
    port: 3000,
    certProvider: "none",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await applyImportedRoute(
    "prj_web",
    "dom_auto",
    route({ sourceHost: "c.sslip.io", certProvider: "custom" }),
  );
  const [primary] = await db
    .select()
    .from(domainsTable)
    .where(eq(domainsTable.id, "dom_auto"));
  assert.equal(primary.certProvider, "letsencrypt");
  assert.equal(primary.entrypoint, "websecure");
  assert.equal(primary.ssl, true);
});

test("a temporary address on a private server keeps plain HTTP, never a self-signed one", async () => {
  await addImportedDomains(
    "prj_web",
    [route({ certProvider: "custom", entrypoint: "websecure" })],
    { slug: "web", ip: IP },
  );
  const [row] = await rows();
  assert.equal(row.certProvider, "none");
  assert.equal(row.entrypoint, "web");
});
