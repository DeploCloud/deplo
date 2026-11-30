import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { tlsCertificates } from "../../db/schema/control-plane/certificates";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import {
  ACME_CERT,
  ACME_KEY,
  ACME_RENEWED_CERT,
  ACME_RENEWED_KEY,
  SHOP_WILDCARD_CERT,
  SHOP_WILDCARD_KEY,
} from "../certificate-test-fixtures";
import { assertHostnameNotAnotherTeams } from "../domains/hostname-claim";
import { assertCertificateGranted, certificateForHostname } from "./coverage";
import {
  addCertificate,
  listCertificates,
  removeCertificate,
  setCertificateTeams,
} from "./store";

let db: TestDb;
let pg: PGlite;

const T0 = "2026-01-01T00:00:00.000Z";
const SHOP = { certPem: SHOP_WILDCARD_CERT, keyPem: SHOP_WILDCARD_KEY };
const ACME = { certPem: ACME_CERT, keyPem: ACME_KEY };

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(TRUNCATE_PROJECT_GRAPH);
  await pg.exec(TRUNCATE_IDENTITY);
  await pg.exec("truncate table tls_certificates, activities cascade;");
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      {
        id: "user_member",
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
      },
      { id: "user_b", teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
    ],
  });
  await seedServer(db);
});

const asAdmin = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const asMember = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: "user_member", teamId: TEAM_A }, fn);
const asTeamB = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: "user_b", teamId: TEAM_B }, fn);

async function customDomain(appId: string, name: string, teamId = TEAM_A) {
  await seedApp(db, { id: appId, teamId }).catch(() => {});
  await db.insert(domainsTable).values({
    id: `dom_${name}`,
    appId,
    name,
    status: "valid",
    isPrimary: false,
    ssl: true,
    certProvider: "custom",
    createdAt: T0,
  });
}

test("every entry point is instance-admin only", async () => {
  for (const call of [
    () => listCertificates(),
    () => addCertificate(SHOP),
    () => removeCertificate("tlscert_x"),
    () => setCertificateTeams("tlscert_x", { allTeams: true, teamIds: [] }),
  ])
    await assert.rejects(() => asMember(call), /instance admin/i);
});

test("an upload is shared with every team, stores its key sealed, and the same pair twice is one row", async () => {
  const list = await asAdmin(() => addCertificate(SHOP));
  assert.equal(list.length, 1);
  assert.equal(list[0].allTeams, true);
  assert.deepEqual(list[0].domains, ["*.shop.example.com", "shop.example.com"]);
  await asAdmin(() => addCertificate(SHOP));
  const rows = await db.select().from(tlsCertificates);
  assert.equal(rows.length, 1);
  assert.ok(!rows[0].keyPemEnc.includes("PRIVATE KEY"));
});

test("a renewal replaces the old pair and keeps its teams", async () => {
  const [first] = await asAdmin(() => addCertificate(ACME));
  await asAdmin(() =>
    setCertificateTeams(first.id, { allTeams: false, teamIds: [TEAM_B] }),
  );
  const list = await asAdmin(() =>
    addCertificate({ certPem: ACME_RENEWED_CERT, keyPem: ACME_RENEWED_KEY }),
  );
  assert.equal(list.length, 1);
  assert.notEqual(list[0].id, first.id);
  assert.equal(list[0].allTeams, false);
  assert.deepEqual(list[0].teamIds, [TEAM_B]);
});

test("a certificate a domain uses cannot be deleted, or taken from its team", async () => {
  const [cert] = await asAdmin(() => addCertificate(SHOP));
  await customDomain("app_shop", "blog.shop.example.com");

  const [listed] = await asAdmin(() => listCertificates());
  assert.deepEqual(
    listed.usedBy.map((u) => u.domain),
    ["blog.shop.example.com"],
  );
  await assert.rejects(
    () => asAdmin(() => removeCertificate(cert.id)),
    /blog\.shop\.example\.com \(alpha\)/,
  );
  await assert.rejects(
    () =>
      asAdmin(() =>
        setCertificateTeams(cert.id, { allTeams: false, teamIds: [TEAM_B] }),
      ),
    /still use it/,
  );
  // Keeping the team that uses it is fine.
  await asAdmin(() =>
    setCertificateTeams(cert.id, { allTeams: false, teamIds: [TEAM_A] }),
  );
  await db.delete(domainsTable);
  assert.deepEqual(await asAdmin(() => removeCertificate(cert.id)), []);
});

test("a team sees only a certificate shared with it, names and dates only", async () => {
  const [cert] = await asAdmin(() => addCertificate(SHOP));
  await asAdmin(() =>
    setCertificateTeams(cert.id, { allTeams: false, teamIds: [TEAM_A] }),
  );
  const seen = await asAdmin(() =>
    certificateForHostname("blog.shop.example.com"),
  );
  assert.deepEqual(Object.keys(seen ?? {}).sort(), [
    "domains",
    "expiresInDays",
    "notAfter",
    "subject",
  ]);
  assert.equal(
    await asTeamB(() => certificateForHostname("blog.shop.example.com")),
    null,
  );
  assert.equal(
    await asAdmin(() => certificateForHostname("other.example.com")),
    null,
  );
});

test("a name under another team's certificate is refused, its own team's is not", async () => {
  const [cert] = await asAdmin(() => addCertificate(SHOP));
  await asAdmin(() =>
    setCertificateTeams(cert.id, { allTeams: false, teamIds: [TEAM_A] }),
  );
  await assert.rejects(
    () => assertHostnameNotAnotherTeams("blog.shop.example.com", TEAM_B, null),
    /belongs to other teams/,
  );
  await assertCertificateGranted("blog.shop.example.com", TEAM_A);
  await assertCertificateGranted("blog.other.example.com", TEAM_B);
});
