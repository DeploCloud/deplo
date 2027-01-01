import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";

import type { PGlite } from "@electric-sql/pglite";
import "reflect-metadata";
import * as x509 from "@peculiar/x509";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { TRUNCATE_INFRA, seedServerRow } from "../data/infra-test-helpers";
import { invalidateFrozen } from "../data/deplo-move/freeze";
import { __resetCooldowns, shouldFire } from "../notify/cooldown";
import { __settleAlertsForTest } from "../notify/dispatch";
import { sweepExpiringAgentCerts } from "./cert-renewal";

let db: TestDb;
let pg: PGlite;

async function duePem(): Promise<string> {
  const keys = (await webcrypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as unknown as CryptoKeyPair;
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: "01",
    name: "CN=deplo-agent",
    notBefore: new Date(Date.now() - 3_600_000),
    notAfter: new Date(Date.now() + 24 * 3_600_000),
    keys,
    signingAlgorithm: { name: "Ed25519" },
  });
  return cert.toString("pem");
}

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(`${TRUNCATE_INFRA}
    truncate table users, teams restart identity cascade;`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
    ],
  });
  invalidateFrozen();
  __resetCooldowns();
});

test("the sweep leaves a server with no link alone: its key renews as it links", async () => {
  // A migration source whose old server agent can never link again, as a past import leaves it.
  await seedServerRow(db, {
    id: "srv_source",
    name: "dokploy-host",
    importOnly: true,
    agent: {
      certFingerprint: "fp_source",
      certPem: await duePem(),
      version: "0.4.0",
    },
  });
  await sweepExpiringAgentCerts();
  await __settleAlertsForTest();

  // A fired alert holds its cooldown slot, so a free slot means none went out.
  assert.ok(
    shouldFire("agent_certificate_failed", "certrenew:srv_source", "failed"),
    "no renewal alert for a server it cannot reach",
  );
});
