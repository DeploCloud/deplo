import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { eq } from "drizzle-orm";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import {
  tlsCertificateKept,
  tlsCertificates,
} from "../../db/schema/control-plane/certificates";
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
  CHAIN_CERT,
  CHAIN_KEY,
  SHOP_WILDCARD_CERT,
  SHOP_WILDCARD_KEY,
} from "../certificate-test-fixtures";
import { assertHostnameNotAnotherTeams } from "../domains/hostname-claim";
import { assertCertificateGranted, certificateForHostname } from "./coverage";
import {
  addCertificate,
  listCertificates,
  removeCertificate,
  saveFoundCertificates,
  setCertificateTeams,
} from "./store";

const EXPIRED_CERT = `-----BEGIN CERTIFICATE-----
MIIBUzCB+qADAgECAhRDIofID39QZMDaAdO2ofApxdjFsTAKBggqhkjOPQQDAjAa
MRgwFgYDVQQDDA9vbGQuZXhhbXBsZS5jb20wHhcNMjAwMTAxMDAwMDAwWhcNMjEw
MTAxMDAwMDAwWjAaMRgwFgYDVQQDDA9vbGQuZXhhbXBsZS5jb20wWTATBgcqhkjO
PQIBBggqhkjOPQMBBwNCAAS+lty0UFeBFO9BldjTUuSfEwuZG6sll4GfChyW2QEm
Ep74+Wi/LMUrzpNQDEMeggbOT15UeGm/axqydPrOmv0Dox4wHDAaBgNVHREEEzAR
gg9vbGQuZXhhbXBsZS5jb20wCgYIKoZIzj0EAwIDSAAwRQIhANyJqVHG8BQZRf2g
u+VB3KFI+fvsV7kZXbhULHEw+N17AiAtBJWNZdGvXnZJiSalG/D9+uWKGuVp1eHZ
HhdWup/Vew==
-----END CERTIFICATE-----
`;

const EXPIRED_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgXYHV3D/6ud6nhQRS
ChTi+w3ddLP2XeMxxpMtCrVWK6WhRANCAAS+lty0UFeBFO9BldjTUuSfEwuZG6sl
l4GfChyW2QEmEp74+Wi/LMUrzpNQDEMeggbOT15UeGm/axqydPrOmv0D
-----END PRIVATE KEY-----
`;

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

async function customDomain(
  appId: string,
  name: string,
  teamId = TEAM_A,
  certProvider = "custom",
) {
  await seedApp(db, { id: appId, teamId }).catch(() => {});
  await db.insert(domainsTable).values({
    id: `dom_${name}`,
    appId,
    name,
    status: "valid",
    isPrimary: false,
    ssl: true,
    certProvider,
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

test("a certificate cannot be narrowed away from a team that already serves a name under it", async () => {
  await customDomain(
    "app_blog",
    "blog.shop.example.com",
    TEAM_B,
    "letsencrypt",
  );
  await assert.rejects(
    () =>
      asAdmin(() =>
        addCertificate(SHOP, { allTeams: false, teamIds: [TEAM_A] }),
      ),
    /blog\.shop\.example\.com \(beta\)/,
  );
  const [cert] = await asAdmin(() => addCertificate(SHOP));
  await assert.rejects(
    () =>
      asAdmin(() =>
        setCertificateTeams(cert.id, { allTeams: false, teamIds: [TEAM_A] }),
      ),
    /Share it with those teams too/,
  );
  await asAdmin(() =>
    setCertificateTeams(cert.id, {
      allTeams: false,
      teamIds: [TEAM_A, TEAM_B],
    }),
  );
});

test("an explicit choice of teams wins over the one a renewal would inherit", async () => {
  const [first] = await asAdmin(() => addCertificate(ACME));
  await asAdmin(() =>
    setCertificateTeams(first.id, { allTeams: false, teamIds: [TEAM_B] }),
  );
  const [renewed] = await asAdmin(() =>
    addCertificate(
      { certPem: ACME_RENEWED_CERT, keyPem: ACME_RENEWED_KEY },
      { allTeams: true, teamIds: [] },
    ),
  );
  assert.equal(renewed.allTeams, true);
});

test("a team that does not exist, or a certificate that does not, is refused by name", async () => {
  const [cert] = await asAdmin(() => addCertificate(SHOP));
  await assert.rejects(
    () =>
      asAdmin(() =>
        setCertificateTeams(cert.id, {
          allTeams: false,
          teamIds: ["team_gone"],
        }),
      ),
    /no longer exist/,
  );
  await assert.rejects(
    () => asAdmin(() => removeCertificate("tlscert_gone")),
    /not in the list/,
  );
  await assert.rejects(
    () =>
      asAdmin(() =>
        setCertificateTeams("tlscert_gone", { allTeams: true, teamIds: [] }),
      ),
    /not in the list/,
  );
});

test("a row whose PEM no longer reads is listed as unreadable and can still be deleted", async () => {
  await db.insert(tlsCertificates).values({
    id: "tlscert_bad",
    sha256: "bad",
    certPem: "garbage",
    keyPemEnc: "x",
    allTeams: true,
    createdAt: T0,
  });
  const [listed] = await asAdmin(() => listCertificates());
  assert.equal(listed.subject, "Unreadable certificate");
  assert.equal(listed.expired, true);
  assert.deepEqual(await asAdmin(() => removeCertificate("tlscert_bad")), []);
});

test("an expired certificate claims no name and covers no domain", async () => {
  await saveFoundCertificates(
    [{ certPem: EXPIRED_CERT, keyPem: EXPIRED_KEY }],
    {
      allTeams: false,
      teamIds: [TEAM_A],
    },
  );
  await assertCertificateGranted("old.example.com", TEAM_B);
  assert.equal(
    await asAdmin(() => certificateForHostname("old.example.com")),
    null,
  );
});

test("the domain form's lookup ignores case, and a blank name asks nothing", async () => {
  await asAdmin(() => addCertificate(SHOP));
  const seen = await asAdmin(() =>
    certificateForHostname("BLOG.Shop.Example.com"),
  );
  assert.equal(seen?.subject, "*.shop.example.com");
  assert.equal(await asAdmin(() => certificateForHostname("  ")), null);
});

test("an App being deleted no longer holds its certificate", async () => {
  const [cert] = await asAdmin(() => addCertificate(SHOP));
  await customDomain("app_gone", "blog.shop.example.com");
  await db
    .update(appsTable)
    .set({ deletingAt: T0 })
    .where(eq(appsTable.id, "app_gone"));
  assert.deepEqual(await asAdmin(() => removeCertificate(cert.id)), []);
});

test("the same certificate uploaded again with its chain fixed replaces the text, not the row", async () => {
  const leaf =
    CHAIN_CERT.split("-----END CERTIFICATE-----")[0] +
    "-----END CERTIFICATE-----\n";
  const [first] = await asAdmin(() =>
    addCertificate({ certPem: leaf, keyPem: CHAIN_KEY }),
  );
  const [again] = await asAdmin(() =>
    addCertificate({ certPem: CHAIN_CERT, keyPem: CHAIN_KEY }),
  );
  assert.equal(again.id, first.id);
  const [row] = await db.select().from(tlsCertificates);
  assert.equal(row.certPem.match(/BEGIN CERTIFICATE/g)?.length, 2);
});

test("the list says where a certificate was found, so its delete is not taken for harmless", async () => {
  const [cert] = await asAdmin(() => addCertificate(SHOP));
  await db
    .insert(tlsCertificateKept)
    .values({ certificateId: cert.id, serverId: "srv_1" });
  const [listed] = await asAdmin(() => listCertificates());
  assert.deepEqual(listed.keptOn, ["srv_1"]);
});

test("a pair brought for one team is refused when another team already serves a name under it", async () => {
  await customDomain(
    "app_blog",
    "blog.shop.example.com",
    TEAM_B,
    "letsencrypt",
  );
  await assert.rejects(
    () => saveFoundCertificates([SHOP], { allTeams: false, teamIds: [TEAM_A] }),
    /Other teams already serve names under it/,
  );
});

test("the refusal names the host asked for, never another team's certificate", async () => {
  const [cert] = await asAdmin(() => addCertificate(SHOP));
  await asAdmin(() =>
    setCertificateTeams(cert.id, { allTeams: false, teamIds: [TEAM_A] }),
  );
  await assert.rejects(
    () => assertCertificateGranted("blog.shop.example.com", TEAM_B),
    (e: Error) =>
      e.message.includes("blog.shop.example.com") &&
      !e.message.includes("*.shop.example.com"),
  );
});
