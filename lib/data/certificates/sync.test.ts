import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { runWithIdentity } from "../../auth/request-context";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  clusterMembers,
  clusters,
} from "../../db/schema/control-plane/clusters";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import {
  servers as serversTable,
  serverTeams,
} from "../../db/schema/control-plane/servers";
import {
  traefikCertificates,
  withTraefikCertificates,
} from "../../deploy/traefik-stack";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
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
  TRAEFIK_STACK,
} from "../certificate-test-fixtures";
import { activities } from "../../db/schema/control-plane/activity";
import {
  tlsCertificateKept,
  tlsCertificates,
} from "../../db/schema/control-plane/certificates";
import {
  addCertificate,
  listCertificates,
  removeCertificate,
  saveFoundCertificates,
  setCertificateTeams,
} from "./store";
import {
  certificateExpiredSince,
  ensureAppCertificates,
  syncCertificatesEverywhere,
  syncServerCertificates,
} from "./sync";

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
let hosts: Map<
  string,
  { yaml: string; applied: number; reads?: number; fail?: string }
>;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await pg.exec(TRUNCATE_PROJECT_GRAPH);
  await pg.exec(TRUNCATE_IDENTITY);
  await pg.exec(
    "truncate table tls_certificates, tls_certificate_kept, activities, cluster_members, clusters cascade;",
  );
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  for (const id of ["srv_1", "srv_2", "srv_3"]) await seedServer(db, id);
  // Nothing on these proxies to read in: only the import test starts with one.
  await db.update(serversTable).set({ certificatesImportedAt: T0 });
  hosts = new Map(
    ["srv_1", "srv_2", "srv_3"].map((id) => [
      id,
      { yaml: TRAEFIK_STACK, applied: 0 },
    ]),
  );
  __setAgentConnectorForTest(async (serverId) => {
    const host = hosts.get(serverId)!;
    return {
      hello: async () => ({ capabilities: ["hostops"] }),
      hostInfo: async () => {
        host.reads = (host.reads ?? 0) + 1;
        return { traefikComposeYaml: host.yaml };
      },
      traefikConfig: async (req: { composeYaml: string }) => {
        if (host.fail) return { ok: false, error: host.fail };
        host.applied++;
        host.yaml = req.composeYaml;
        return { ok: true, error: "", composeYaml: host.yaml };
      },
      close: () => {},
    } as unknown as AgentConnection;
  });
});

const asAdmin = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

const onHost = (serverId: string) =>
  traefikCertificates(hosts.get(serverId)!.yaml).map((c) => c.certPem.trim());

async function customDomain(
  appId: string,
  name: string,
  serverId = "srv_1",
  extra: { teamId?: string; certProvider?: string; tunnel?: boolean } = {},
) {
  await seedApp(db, { id: appId, serverId, teamId: extra.teamId });
  await db.insert(domainsTable).values({
    id: `dom_${appId}`,
    appId,
    name,
    status: "valid",
    isPrimary: true,
    ssl: true,
    certProvider: extra.certProvider ?? "custom",
    tunnel: extra.tunnel ?? null,
    createdAt: T0,
  });
}

test("a certificate goes only to the server that serves a domain it covers, and once", async () => {
  await asAdmin(() =>
    addCertificate({ certPem: SHOP_WILDCARD_CERT, keyPem: SHOP_WILDCARD_KEY }),
  );
  await customDomain("app_shop", "blog.shop.example.com");

  assert.equal(await syncServerCertificates("srv_1"), "applied");
  assert.equal(await syncServerCertificates("srv_1"), "unchanged");
  assert.equal(await syncServerCertificates("srv_2"), "unchanged");
  assert.deepEqual(onHost("srv_1"), [SHOP_WILDCARD_CERT.trim()]);
  assert.equal(hosts.get("srv_1")!.applied, 1);
  assert.equal(hosts.get("srv_2")!.applied, 0);
});

test("a domain that stops serving HTTPS takes it off the proxy", async () => {
  await asAdmin(() =>
    addCertificate({ certPem: SHOP_WILDCARD_CERT, keyPem: SHOP_WILDCARD_KEY }),
  );
  await customDomain("app_shop", "blog.shop.example.com");
  await syncServerCertificates("srv_1");
  await db.update(domainsTable).set({ certProvider: "none" });
  assert.equal(await syncServerCertificates("srv_1"), "applied");
  assert.deepEqual(onHost("srv_1"), []);
});

test("a Let's Encrypt domain it covers keeps it on its server, as the proxy would serve it anyway", async () => {
  await asAdmin(() =>
    addCertificate({
      certPem: SHOP_WILDCARD_CERT,
      keyPem: SHOP_WILDCARD_KEY,
    }),
  );
  await customDomain("app_shop", "blog.shop.example.com");
  await db.update(domainsTable).set({ certProvider: "letsencrypt" });
  assert.equal(await syncServerCertificates("srv_1"), "applied");
  assert.equal(onHost("srv_1").length, 1);
  const [listed] = await asAdmin(() => listCertificates());
  assert.deepEqual(listed.usedBy, []);
});

test("a cluster App's certificate is on every member, since any may take it over", async () => {
  await db.insert(clusters).values({ id: "clu_eu", name: "eu", createdAt: T0 });
  for (const id of ["srv_2", "srv_3"])
    await db
      .insert(clusterMembers)
      .values({ serverId: id, clusterId: "clu_eu", joinedAt: T0 });
  await asAdmin(() =>
    addCertificate({ certPem: SHOP_WILDCARD_CERT, keyPem: SHOP_WILDCARD_KEY }),
  );
  await customDomain("app_shop", "blog.shop.example.com", "srv_2");
  await db
    .update(appsTable)
    .set({ clusterId: "clu_eu" })
    .where(eq(appsTable.id, "app_shop"));

  await syncServerCertificates("srv_2");
  await syncServerCertificates("srv_3");
  await syncServerCertificates("srv_1");
  assert.equal(onHost("srv_2").length, 1);
  assert.equal(onHost("srv_3").length, 1);
  assert.equal(onHost("srv_1").length, 0);
});

test("the first sync reads in what the proxy already holds, and keeps it there", async () => {
  hosts.get("srv_1")!.yaml = withTraefikCertificates(TRAEFIK_STACK, [
    { certPem: ACME_CERT, keyPem: ACME_KEY },
  ]);
  await db
    .update(serversTable)
    .set({ certificatesImportedAt: null })
    .where(eq(serversTable.id, "srv_1"));
  await customDomain("app_acme", "acme.example.com");

  assert.equal(await syncServerCertificates("srv_1"), "unchanged");
  // No domain left uses it: it stays where it was found, since it may serve a name Deplo does not route.
  await db.delete(domainsTable);
  assert.equal(await syncServerCertificates("srv_1"), "unchanged");
  assert.equal(await syncServerCertificates("srv_2"), "unchanged");
  const [found] = await asAdmin(() => listCertificates());
  assert.equal(found.allTeams, true);
  assert.deepEqual(found.domains, ["acme.example.com", "www.acme.example.com"]);
  assert.deepEqual(onHost("srv_1"), [ACME_CERT.trim()]);
});

test("an App's servers get its certificate before its route, and a failure never blocks the route", async () => {
  await asAdmin(() =>
    addCertificate({ certPem: SHOP_WILDCARD_CERT, keyPem: SHOP_WILDCARD_KEY }),
  );
  await customDomain("app_shop", "blog.shop.example.com");
  await ensureAppCertificates("app_shop", ["srv_1", "srv_2"]);
  assert.equal(onHost("srv_1").length, 1);
  assert.equal(onHost("srv_2").length, 1);

  __setAgentConnectorForTest(async () => {
    throw new Error("offline");
  });
  await ensureAppCertificates("app_shop", ["srv_1"]);
});

const SHOP = { certPem: SHOP_WILDCARD_CERT, keyPem: SHOP_WILDCARD_KEY };
const ACME = { certPem: ACME_CERT, keyPem: ACME_KEY };

test("a proxy Deplo did not install, and an imported server, are left alone", async () => {
  await asAdmin(() => addCertificate(SHOP));
  await customDomain("app_shop", "blog.shop.example.com");
  hosts.get("srv_1")!.yaml = "";
  assert.equal(await syncServerCertificates("srv_1"), "skipped");
  await db
    .update(serversTable)
    .set({ importOnly: true })
    .where(eq(serversTable.id, "srv_2"));
  assert.equal(await syncServerCertificates("srv_2"), "skipped");
  assert.equal(hosts.get("srv_2")!.applied, 0);
});

test("a proxy that refuses says why, and the trail hears it once however often it is retried", async () => {
  await asAdmin(() => addCertificate(SHOP));
  await customDomain("app_shop", "blog.shop.example.com");
  hosts.get("srv_1")!.fail = "service traefik: configs are not supported";
  await assert.rejects(
    () => syncServerCertificates("srv_1"),
    /Docker Compose 2\.23\.1 or newer/,
  );
  await syncCertificatesEverywhere();
  await syncCertificatesEverywhere();
  const lines = (await db.select().from(activities)).filter((a) =>
    a.message.startsWith("Could not install TLS certificates on srv_1"),
  );
  assert.equal(lines.length, 1);
  // Once it works again, a later failure is news again.
  hosts.get("srv_1")!.fail = undefined;
  await syncCertificatesEverywhere();
  assert.equal(onHost("srv_1").length, 1);
});

test("only names the proxy serves over HTTPS count: a tunnel or plain HTTP takes nothing", async () => {
  await asAdmin(() => addCertificate(SHOP));
  await customDomain("app_a", "a.shop.example.com", "srv_1", { tunnel: true });
  await customDomain("app_b", "b.shop.example.com", "srv_2", {
    certProvider: "none",
  });
  await customDomain("app_c", "c.shop.example.com", "srv_3");
  assert.equal(await syncServerCertificates("srv_1"), "unchanged");
  assert.equal(await syncServerCertificates("srv_2"), "unchanged");
  assert.equal(await syncServerCertificates("srv_3"), "applied");
});

test("a certificate goes only where its team serves the name, and an expired one goes nowhere", async () => {
  const [cert] = await asAdmin(() => addCertificate(SHOP));
  await asAdmin(() =>
    setCertificateTeams(cert.id, { allTeams: false, teamIds: [TEAM_A] }),
  );
  // Written straight in, as a row from before the refusal existed would be.
  await customDomain("app_b", "blog.shop.example.com", "srv_2", {
    teamId: TEAM_B,
  });
  assert.equal(await syncServerCertificates("srv_2"), "unchanged");

  await saveFoundCertificates([{ certPem: EXPIRED_CERT, keyPem: EXPIRED_KEY }]);
  await customDomain("app_old", "old.example.com", "srv_3");
  assert.equal(await syncServerCertificates("srv_3"), "unchanged");
});

test("a renewal of a certificate found on a proxy stays on that proxy, and a delete takes it off", async () => {
  hosts.get("srv_1")!.yaml = withTraefikCertificates(TRAEFIK_STACK, [ACME]);
  await db
    .update(serversTable)
    .set({ certificatesImportedAt: null })
    .where(eq(serversTable.id, "srv_1"));
  assert.equal(await syncServerCertificates("srv_1"), "unchanged");

  const [renewed] = await asAdmin(() =>
    addCertificate({ certPem: ACME_RENEWED_CERT, keyPem: ACME_RENEWED_KEY }),
  );
  assert.equal(await syncServerCertificates("srv_1"), "applied");
  assert.deepEqual(onHost("srv_1"), [ACME_RENEWED_CERT.trim()]);

  await asAdmin(() => removeCertificate(renewed.id));
  assert.equal(await syncServerCertificates("srv_1"), "applied");
  assert.deepEqual(onHost("srv_1"), []);
});

test("two proxies holding the same pair are read in at once without a clash", async () => {
  for (const id of ["srv_1", "srv_2"]) {
    hosts.get(id)!.yaml = withTraefikCertificates(TRAEFIK_STACK, [ACME]);
  }
  await db.update(serversTable).set({ certificatesImportedAt: null });
  const outcomes = await Promise.all([
    syncServerCertificates("srv_1"),
    syncServerCertificates("srv_2"),
  ]);
  assert.deepEqual(outcomes, ["unchanged", "unchanged"]);
  assert.equal((await db.select().from(tlsCertificates)).length, 1);
  assert.equal((await db.select().from(tlsCertificateKept)).length, 2);
});

test("a pair found on a server is shared like that server, unless another team already serves a name under it", async () => {
  await db
    .update(serversTable)
    .set({ allTeams: false, certificatesImportedAt: null })
    .where(eq(serversTable.id, "srv_1"));
  await db.insert(serverTeams).values({ serverId: "srv_1", teamId: TEAM_B });
  hosts.get("srv_1")!.yaml = withTraefikCertificates(TRAEFIK_STACK, [ACME]);
  await syncServerCertificates("srv_1");
  let [found] = await asAdmin(() => listCertificates());
  assert.equal(found.allTeams, false);
  assert.deepEqual(found.teamIds, [TEAM_B]);
  assert.deepEqual(found.keptOn, ["srv_1"]);

  await pg.exec("truncate table tls_certificates cascade;");
  await customDomain("app_a", "acme.example.com", "srv_2", {
    certProvider: "letsencrypt",
  });
  await db
    .update(serversTable)
    .set({ certificatesImportedAt: null })
    .where(eq(serversTable.id, "srv_1"));
  await syncServerCertificates("srv_1");
  [found] = await asAdmin(() => listCertificates());
  assert.equal(found.allTeams, true);
});

test("two first syncs at once keep only what was really there before", async () => {
  await asAdmin(() => addCertificate(SHOP));
  await customDomain("app_shop", "blog.shop.example.com");
  await db
    .update(serversTable)
    .set({ certificatesImportedAt: null })
    .where(eq(serversTable.id, "srv_1"));
  await Promise.all([
    syncServerCertificates("srv_1"),
    syncServerCertificates("srv_1"),
  ]);
  assert.equal(onHost("srv_1").length, 1);
  assert.equal((await db.select().from(tlsCertificateKept)).length, 0);
});

test("a cluster App's new domain reaches every member at once, not at the next sweep", async () => {
  await db.insert(clusters).values({ id: "clu_eu", name: "eu", createdAt: T0 });
  for (const id of ["srv_2", "srv_3"])
    await db
      .insert(clusterMembers)
      .values({ serverId: id, clusterId: "clu_eu", joinedAt: T0 });
  await asAdmin(() => addCertificate(SHOP));
  await customDomain("app_shop", "blog.shop.example.com", "srv_2");
  await db
    .update(appsTable)
    .set({ clusterId: "clu_eu" })
    .where(eq(appsTable.id, "app_shop"));
  await ensureAppCertificates("app_shop", ["srv_2"]);
  assert.equal(onHost("srv_2").length, 1);
  assert.equal(onHost("srv_3").length, 1);
});

test("with no certificate at all, a reroute asks no server anything", async () => {
  await customDomain("app_shop", "blog.shop.example.com");
  await ensureAppCertificates("app_shop", ["srv_1"]);
  assert.equal(hosts.get("srv_1")!.reads ?? 0, 0);
});

test("a certificate that ran out since the last look is noticed once", async (t) => {
  await saveFoundCertificates([ACME]);
  const end = Date.parse("2051-03-27T15:44:21Z");
  t.mock.method(Date, "now", () => end + 60_000);
  assert.equal(await certificateExpiredSince(end - 15 * 60_000), true);
  assert.equal(await certificateExpiredSince(end + 30_000), false);
});
