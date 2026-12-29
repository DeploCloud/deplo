import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";

process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pg-"));

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { domains as domainsTable } from "../db/schema/control-plane/domains";
import { servers as serversTable } from "../db/schema/control-plane/servers";
import { runWithIdentity } from "../auth/request-context";
import { seedIdentity, TEAM_A, USER_1 } from "./identity-test-helpers";
import {
  seedServer,
  seedApp,
  SERVER_1,
  TRUNCATE_PROJECT_GRAPH,
} from "./app-graph-test-helpers";
import { ensureAutoDomain, ensureExtraDomain } from "./domains/auto-domains";
import { loadDomain, loadDomainsForApp } from "./app-graph-load";
import { regenerateAutoDomain } from "../domains/auto-domain-suggestion";
import { addDomain, removeDomain, updateDomain } from "./domains/crud";
import {
  domainDnsHints,
  sweepDomainDns,
  verifyDomain,
  __setDnsResolve4ForTest,
  __setDnsResolve6ForTest,
  __resetDnsResolve4ForTest,
} from "./domains/dns-check";
import {
  __resetAgentAddressesForTest,
  __setAgentAddressesForTest,
} from "./servers/addresses";
import { eq } from "drizzle-orm";
import { setPrimaryDomain } from "./domains/primary-domain";
import { routableRoutes } from "./domains/routes";
import { sweepCloudflareCertificates } from "./domains/cloudflare-mode";
import {
  __resetDnsLookupForTest,
  __setDnsLookupForTest,
} from "../outbound-url";
import { activities as activityTable } from "../db/schema/control-plane/activity";
import { instanceSettings } from "../db/schema/control-plane/instance";

const SERVER_IP = "10.0.0.1";
const CLOUDFLARE_IP = "104.16.1.1";
const ELSEWHERE_IP = "203.0.113.9";

let db: TestDb;
let pg: PGlite;
const realFetch = globalThis.fetch;
let probeAnswer: () => Response = () => new Response("ok");

// What a request through Cloudflare to the domain gets back.
function answerProbe(status: number, headers: Record<string, string> = {}) {
  probeAnswer = () => new Response(null, { status, headers });
}

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  globalThis.fetch = realFetch;
  __resetDnsLookupForTest();
  __resetTestDb();
  __resetDnsResolve4ForTest();
  __resetAgentAddressesForTest();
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
  probeAnswer = () => new Response("ok");
  globalThis.fetch = async () => probeAnswer();
  __setDnsLookupForTest(async () => [{ address: CLOUDFLARE_IP }]);
});

const asUser1 = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

test("addDomain: a host already pointing at the server is born valid + ssl", async () => {
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  const d = await asUser1(() => addDomain("prj_1", "live.example.io", {}));
  assert.equal(d.status, "valid");
  assert.equal(d.ssl, true);
});

test("addDomain: a Cloudflare-proxied host is born on Let's Encrypt + ssl", async () => {
  __setDnsResolve4ForTest(async () => [CLOUDFLARE_IP]);
  const d = await asUser1(() => addDomain("prj_1", "cf.example.io", {}));
  assert.equal(d.status, "cloudflare");
  assert.equal(d.ssl, true);
  assert.equal(d.certProvider, "letsencrypt");
  const [row] = await db.select().from(domainsTable);
  assert.equal(row.certProvider, "letsencrypt", "the choice must be persisted");
});

test("addDomain: a directly-pointed host stays cert-less (certs remain opt-in)", async () => {
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  const d = await asUser1(() => addDomain("prj_1", "direct.example.io", {}));
  assert.equal(d.status, "valid");
  assert.equal(d.certProvider, "none", "only a PROXIED host opts itself in");
});

test("addDomain: an explicit provider survives the Cloudflare detection", async () => {
  __setDnsResolve4ForTest(async () => [CLOUDFLARE_IP]);
  const d = await asUser1(() =>
    addDomain("prj_1", "cf-le.example.io", { certProvider: "letsencrypt" }),
  );
  assert.equal(d.status, "cloudflare");
  assert.equal(
    d.certProvider,
    "letsencrypt",
    "asking for an origin certificate stays legitimate behind a proxy",
  );
});

test("addDomain: a host that doesn't resolve yet is pending, not misconfigured", async () => {
  __setDnsResolve4ForTest(async () => {
    throw new Error("NXDOMAIN");
  });
  const d = await asUser1(() => addDomain("prj_1", "new.example.io", {}));
  assert.equal(d.status, "pending");
  assert.equal(d.ssl, false);
});

test("addDomain: a host resolving elsewhere is born misconfigured", async () => {
  __setDnsResolve4ForTest(async () => [ELSEWHERE_IP]);
  const d = await asUser1(() => addDomain("prj_1", "wrong.example.io", {}));
  assert.equal(d.status, "misconfigured");
  assert.equal(d.ssl, false);
});

test("verifyDomain: pending → valid reports statusChanged; re-verify doesn't", async () => {
  __setDnsResolve4ForTest(async () => []);
  const d = await asUser1(() => addDomain("prj_1", "flip.example.io", {}));
  assert.equal(d.status, "pending");

  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  const flipped = await asUser1(() => verifyDomain(d.id));
  assert.equal(flipped.status, "valid");
  assert.equal(flipped.ssl, true);
  assert.equal(flipped.statusChanged, true, "the flip must report a change");

  const again = await asUser1(() => verifyDomain(d.id));
  assert.equal(again.status, "valid");
  assert.equal(again.statusChanged, false, "a settled re-check is a no-op");
});

test("verifyDomain: an unresolvable host stays pending and never gains ssl", async () => {
  __setDnsResolve4ForTest(async () => []);
  const d = await asUser1(() => addDomain("prj_1", "wait.example.io", {}));
  const checked = await asUser1(() => verifyDomain(d.id));
  assert.equal(checked.status, "pending");
  assert.equal(checked.ssl, false, "pending must not turn ssl on");
  assert.equal(checked.statusChanged, false);
});

test("verifyDomain: pending → cloudflare also settles the certificate provider", async () => {
  __setDnsResolve4ForTest(async () => []);
  const d = await asUser1(() => addDomain("prj_1", "later-cf.example.io", {}));
  assert.equal(d.certProvider, "none");

  __setDnsResolve4ForTest(async () => [CLOUDFLARE_IP]);
  const flipped = await asUser1(() => verifyDomain(d.id));
  assert.equal(flipped.status, "cloudflare");
  assert.equal(flipped.certProvider, "letsencrypt");
  assert.equal(flipped.statusChanged, true);
  const [row] = await db.select().from(domainsTable);
  assert.equal(row.certProvider, "letsencrypt");

  const again = await asUser1(() => verifyDomain(d.id));
  assert.equal(again.certProvider, "letsencrypt");
  assert.equal(again.statusChanged, false, "a settled re-check is a no-op");
});

test("verifyDomain: a working provider behind Cloudflare is left alone", async () => {
  __setDnsResolve4ForTest(async () => [CLOUDFLARE_IP]);
  const d = await asUser1(() => addDomain("prj_1", "own-cert.example.io", {}));
  await asUser1(() => updateDomain(d.id, { certProvider: "cloudflare" }));
  const checked = await asUser1(() => verifyDomain(d.id));
  assert.equal(checked.status, "cloudflare");
  assert.equal(checked.certProvider, "cloudflare");
  assert.equal(checked.statusChanged, false);
});

test("verifyDomain: Flexible mode moves a proxied domain off its certificate", async () => {
  __setDnsResolve4ForTest(async () => [CLOUDFLARE_IP]);
  const d = await asUser1(() => addDomain("prj_1", "flex.example.io", {}));
  answerProbe(302, { location: "https://flex.example.io/" });
  const checked = await asUser1(() => verifyDomain(d.id));
  assert.equal(checked.certProvider, "none");
  assert.equal(checked.statusChanged, true, "the route has to be re-applied");
  const entries = await db
    .select({ message: activityTable.message, actor: activityTable.actor })
    .from(activityTable);
  const entry = entries.find((e) => e.message.startsWith("Switched"));
  assert.match(entry?.message ?? "", /flex\.example\.io to no certificate/);
  assert.equal(entry?.actor, "Deplo");
});

test("verifyDomain: Full (strict) moves Cloudflare's certificate onto Let's Encrypt", async () => {
  __setDnsResolve4ForTest(async () => [CLOUDFLARE_IP]);
  const d = await asUser1(() => addDomain("prj_1", "strict.example.io", {}));
  await asUser1(() => updateDomain(d.id, { certProvider: "cloudflare" }));
  answerProbe(526);
  const checked = await asUser1(() => verifyDomain(d.id));
  assert.equal(checked.certProvider, "letsencrypt");
});

test("verifyDomain: a probe that fails changes nothing", async () => {
  __setDnsResolve4ForTest(async () => [CLOUDFLARE_IP]);
  const d = await asUser1(() => addDomain("prj_1", "down.example.io", {}));
  globalThis.fetch = async () => {
    throw new Error("network down");
  };
  const checked = await asUser1(() => verifyDomain(d.id));
  assert.equal(checked.certProvider, "letsencrypt");
  assert.equal(checked.statusChanged, false);
});

test("verifyDomain: un-proxying a domain never strips the certificate it gained", async () => {
  __setDnsResolve4ForTest(async () => [CLOUDFLARE_IP]);
  const d = await asUser1(() => addDomain("prj_1", "grey.example.io", {}));
  assert.equal(d.certProvider, "letsencrypt");
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  const checked = await asUser1(() => verifyDomain(d.id));
  assert.equal(checked.status, "valid");
  assert.equal(checked.certProvider, "letsencrypt");
});

test("sweepCloudflareCertificates: Full mode gives a cert-less proxied domain Let's Encrypt", async () => {
  __setDnsResolve4ForTest(async () => [CLOUDFLARE_IP]);
  const d = await asUser1(() => addDomain("prj_1", "full.example.io", {}));
  await asUser1(() => updateDomain(d.id, { certProvider: "none" }));
  answerProbe(503, { "x-deplo-offline": "1" });
  await sweepCloudflareCertificates();
  const row = await loadDomain(d.id);
  assert.equal(row?.certProvider, "letsencrypt");
});

test("sweepCloudflareCertificates: a tunnel domain is never probed", async () => {
  await db.insert(domainsTable).values({
    id: "dom_tun",
    appId: "prj_1",
    name: "tun.example.io",
    status: "cloudflare",
    isPrimary: false,
    ssl: true,
    certProvider: "cloudflare",
    tunnel: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  let probed = false;
  globalThis.fetch = async () => {
    probed = true;
    return new Response(null, { status: 526 });
  };
  await sweepCloudflareCertificates();
  assert.equal(probed, false);
  assert.equal((await loadDomain("dom_tun"))?.certProvider, "cloudflare");
});

test("verifyDomain: wrong-address DNS settles misconfigured", async () => {
  __setDnsResolve4ForTest(async () => []);
  const d = await asUser1(() => addDomain("prj_1", "bad.example.io", {}));
  __setDnsResolve4ForTest(async () => [ELSEWHERE_IP]);
  const checked = await asUser1(() => verifyDomain(d.id));
  assert.equal(checked.status, "misconfigured");
  assert.equal(checked.ssl, false);
  assert.equal(checked.statusChanged, true);
});

test("rename to a pre-pointed host keeps the domain routable (checked at write)", async () => {
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  const d = await asUser1(() => addDomain("prj_1", "old.example.io", {}));
  assert.equal(d.status, "valid");

  await asUser1(() => updateDomain(d.id, { name: "next.example.io" }));
  const rows = await db.select().from(domainsTable);
  const renamed = rows.find((r) => r.id === d.id)!;
  assert.equal(renamed.name, "next.example.io");
  assert.equal(
    renamed.status,
    "valid",
    "pre-pointed rename never drops routing",
  );
  assert.equal(renamed.ssl, true);
});

test("rename onto a proxied host picks up a certificate too", async () => {
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  const d = await asUser1(() => addDomain("prj_1", "plain.example.io", {}));
  assert.equal(d.certProvider, "none");

  __setDnsResolve4ForTest(async () => [CLOUDFLARE_IP]);
  await asUser1(() =>
    updateDomain(d.id, { name: "moved-cf.example.io", certProvider: "none" }),
  );
  const rows = await db.select().from(domainsTable);
  const renamed = rows.find((r) => r.id === d.id)!;
  assert.equal(renamed.status, "cloudflare");
  assert.equal(renamed.certProvider, "letsencrypt");
});

test("rename onto a proxied host respects a certificate the user DID change", async () => {
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  const d = await asUser1(() =>
    addDomain("prj_1", "was-le.example.io", { certProvider: "letsencrypt" }),
  );

  __setDnsResolve4ForTest(async () => [CLOUDFLARE_IP]);
  await asUser1(() =>
    updateDomain(d.id, { name: "now-cf.example.io", certProvider: "none" }),
  );
  const rows = await db.select().from(domainsTable);
  const renamed = rows.find((r) => r.id === d.id)!;
  assert.equal(renamed.status, "cloudflare");
  assert.equal(renamed.certProvider, "none");
});

test("rename of the generated nip.io domain checks the new host, not its provenance", async () => {
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  await ensureAutoDomain("prj_1", {
    slug: "app",
    ip: SERVER_IP,
    defaultPort: 3000,
  });
  const [auto] = await db.select().from(domainsTable);
  assert.equal(auto.source, "auto");
  assert.equal(auto.status, "valid");

  __setDnsResolve4ForTest(async () => []);
  await asUser1(() => updateDomain(auto.id, { name: "mine.example.io" }));
  const [renamed] = await db.select().from(domainsTable);
  assert.equal(renamed.name, "mine.example.io");
  assert.equal(renamed.status, "pending");
  assert.equal(renamed.ssl, false);
});

test("rename to an unresolvable host drops to pending and stops ssl", async () => {
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  const d = await asUser1(() => addDomain("prj_1", "was.example.io", {}));
  __setDnsResolve4ForTest(async () => []);
  await asUser1(() => updateDomain(d.id, { name: "unset.example.io" }));
  const rows = await db.select().from(domainsTable);
  const renamed = rows.find((r) => r.id === d.id)!;
  assert.equal(renamed.status, "pending");
  assert.equal(renamed.ssl, false);
});

test("proxied: a host answered by another proxy is routed, not dropped", async () => {
  __setDnsResolve4ForTest(async () => [ELSEWHERE_IP]);
  const d = await asUser1(() =>
    addDomain("prj_1", "cdn.example.io", { proxied: true }),
  );
  assert.equal(d.status, "misconfigured");
  assert.equal(d.proxied, true);
  assert.equal(d.ssl, true);

  const routes = await asUser1(() => routableRoutes("prj_1"));
  assert.deepEqual(
    routes.map((r) => r.name),
    ["cdn.example.io"],
  );
});

test("proxied: the SAME host without the flag stays off the router", async () => {
  __setDnsResolve4ForTest(async () => [ELSEWHERE_IP]);
  const d = await asUser1(() => addDomain("prj_1", "cdn.example.io", {}));
  assert.equal(d.status, "misconfigured");
  assert.equal(d.proxied, undefined);
  assert.deepEqual(await asUser1(() => routableRoutes("prj_1")), []);
});

test("proxied: turning the switch on routes an already-misconfigured host", async () => {
  __setDnsResolve4ForTest(async () => [ELSEWHERE_IP]);
  const d = await asUser1(() => addDomain("prj_1", "late.example.io", {}));
  assert.deepEqual(await asUser1(() => routableRoutes("prj_1")), []);

  await asUser1(() => updateDomain(d.id, { proxied: true }));
  const routes = await asUser1(() => routableRoutes("prj_1"));
  assert.deepEqual(
    routes.map((r) => r.name),
    ["late.example.io"],
  );
  const [row] = await db.select().from(domainsTable);
  assert.equal(row.proxied, true);
  assert.equal(row.ssl, true);
});

test("proxied: a verify leaves the declaration (and the routing) alone", async () => {
  __setDnsResolve4ForTest(async () => [ELSEWHERE_IP]);
  const d = await asUser1(() =>
    addDomain("prj_1", "stays.example.io", { proxied: true }),
  );
  const checked = await asUser1(() => verifyDomain(d.id));
  assert.equal(checked.status, "misconfigured");
  assert.equal(checked.ssl, true);
  assert.equal((await asUser1(() => routableRoutes("prj_1"))).length, 1);
});

test("proxied: a declared host can be the primary, a plain misconfigured one can't", async () => {
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  await asUser1(() => addDomain("prj_1", "first.example.io", {}));
  __setDnsResolve4ForTest(async () => [ELSEWHERE_IP]);
  const cdn = await asUser1(() =>
    addDomain("prj_1", "second.example.io", { proxied: true }),
  );
  const plain = await asUser1(() => addDomain("prj_1", "third.example.io", {}));

  await asUser1(() => setPrimaryDomain(cdn.id));
  const rows = await db.select().from(domainsTable);
  assert.equal(rows.find((r) => r.id === cdn.id)!.isPrimary, true);

  await assert.rejects(
    () => asUser1(() => setPrimaryDomain(plain.id)),
    /misconfigured/,
  );
});

const SERVER_V6 = "2001:db8::1";
const STRAY_V6 = "2001:db8::99";

// An agent that lists its addresses is what makes the server's IPv6 known.
async function agentReportsV6(): Promise<void> {
  await pg.exec(`update servers set agent_cert_fingerprint = 'fp-v6'`);
  __setAgentAddressesForTest(async () => [SERVER_IP, SERVER_V6]);
}

test("ipv6: a domain whose only record is an AAAA at the server is valid", async () => {
  await agentReportsV6();
  __setDnsResolve4ForTest(async () => []);
  __setDnsResolve6ForTest(async () => [SERVER_V6]);
  const d = await asUser1(() => addDomain("prj_1", "v6.example.io", {}));
  assert.equal(d.status, "valid");
});

test("ipv6: a right A beside an AAAA elsewhere is misconfigured once the server's IPv6 is known", async () => {
  await agentReportsV6();
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  __setDnsResolve6ForTest(async () => [STRAY_V6]);
  const d = await asUser1(() => addDomain("prj_1", "stray.example.io", {}));
  assert.equal(d.status, "misconfigured");
});

test("ipv6: without an agent to list the server's IPv6, an AAAA is not judged", async () => {
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  __setDnsResolve6ForTest(async () => [STRAY_V6]);
  const d = await asUser1(() => addDomain("prj_1", "old.example.io", {}));
  assert.equal(d.status, "valid");
});

test("ipv6: the drift check flips a valid domain when a stray AAAA appears, and the row names it", async () => {
  await agentReportsV6();
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  const d = await asUser1(() => addDomain("prj_1", "drift.example.io", {}));
  assert.equal(d.status, "valid");

  __setDnsResolve6ForTest(async () => [STRAY_V6]);
  await sweepDomainDns();
  const [row] = await db
    .select()
    .from(domainsTable)
    .where(eq(domainsTable.id, d.id));
  assert.equal(row.status, "misconfigured");

  const hints = await asUser1(() =>
    domainDnsHints("prj_1", [{ ...d, status: "misconfigured" }]),
  );
  assert.equal(hints.serverIpv6, SERVER_V6);
  assert.deepEqual(hints.strays[d.id], { type: "AAAA", address: STRAY_V6 });
});

// A check only ever adds a route: a domain that serves keeps it through every negative verdict, with the warning.
test("a served domain keeps its route whatever the checks say, until a person removes it", async () => {
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  const d = await asUser1(() => addDomain("prj_1", "kept.example.io", {}));
  const routed = async () =>
    (await routableRoutes("prj_1")).some((r) => r.name === d.name);
  const row = async () => (await loadDomain(d.id))!;
  assert.equal(await routed(), true);

  __setDnsResolve4ForTest(async () => []);
  await sweepDomainDns();
  assert.equal((await row()).status, "pending");
  assert.equal(await routed(), true, "a name that stopped resolving");

  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  await asUser1(() => verifyDomain(d.id));
  __setDnsResolve4ForTest(async () => [ELSEWHERE_IP]);
  await sweepDomainDns();
  assert.equal((await row()).status, "misconfigured");
  assert.equal(await routed(), true, "a record that moved");

  const checked = await asUser1(() => verifyDomain(d.id));
  assert.equal(checked.status, "misconfigured");
  assert.equal(checked.ssl, true);
  assert.equal(await routed(), true, "a person's Check");

  await asUser1(() => removeDomain(d.id));
  assert.equal(await routed(), false);
});

test("renaming to a generated address preserves routing settings and existing redirects", async () => {
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  const config = {
    port: 8080,
    entrypoint: "websecure" as const,
    certProvider: "custom" as const,
    middlewares: ["custom-auth"],
    securityHeaders: false,
    corsOrigins: ["https://client.example.com"],
    proxied: true,
    www: "toThis" as const,
  };
  const domain = await asUser1(() => addDomain("prj_1", "example.com", config));
  const before = await loadDomain(domain.id);
  const name = regenerateAutoDomain("web-otter-0a000001.deplo.site");
  await asUser1(() =>
    updateDomain(domain.id, { ...config, name, www: "none" }),
  );
  const after = await loadDomain(domain.id);
  assert.ok(before && after);
  for (const key of [
    "port",
    "entrypoint",
    "certProvider",
    "middlewares",
    "securityHeaders",
    "corsOrigins",
    "proxied",
    "primary",
  ] as const)
    assert.deepEqual(after[key], before[key], key);
  assert.equal(after.name, name);
  const redirect = (await loadDomainsForApp("prj_1")).find(
    (row) => row.name === "www.example.com",
  );
  assert.equal(redirect?.redirectTo, name);
});

test("an auto name in the instance's zone is born with a certificate, even when none was asked (WL-15)", async () => {
  await db.insert(instanceSettings).values({
    id: "default",
    generatedDomainZone: "apps.acme.com",
    updatedAt: "2026-12-10T00:00:00.000Z",
  });
  try {
    __setDnsResolve4ForTest(async () => [SERVER_IP]);
    const name = await asUser1(() =>
      ensureAutoDomain("prj_1", {
        slug: "shop",
        ip: SERVER_IP,
        defaultPort: 3000,
        certProvider: "none",
      }),
    );
    assert.match(name ?? "", /\.apps\.acme\.com$/);
    const [dom] = await db.select().from(domainsTable);
    assert.equal(dom.certProvider, "letsencrypt");
    assert.equal(dom.ssl, true);
  } finally {
    await db.delete(instanceSettings);
  }
});

test("Cloudflare's proxy switched on is noted, and never reported as a domain that points elsewhere", async () => {
  __setDnsResolve4ForTest(async () => [SERVER_IP]);
  const d = await asUser1(() => addDomain("prj_1", "orange.example.io", {}));
  assert.equal(d.status, "valid");
  __setDnsResolve4ForTest(async () => [CLOUDFLARE_IP]);
  await sweepDomainDns();
  assert.equal((await loadDomain(d.id))!.status, "cloudflare");
});

// Rows an older Deplo or an import wrote: routed by their status alone, with `ssl` off.
test("a domain served with ssl off keeps its route through a wrong DNS answer too", async () => {
  const served = {
    appId: "prj_1",
    status: "valid",
    isPrimary: false,
    ssl: false,
    source: "custom",
    port: 3000,
    certProvider: "none",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  await db.insert(domainsTable).values([
    { ...served, id: "dom_checked", name: "checked.example.io" },
    { ...served, id: "dom_swept", name: "swept.example.io" },
  ]);
  __setDnsResolve4ForTest(async () => [ELSEWHERE_IP]);
  await asUser1(() => verifyDomain("dom_checked"));
  await sweepDomainDns();
  assert.equal((await loadDomain("dom_checked"))!.status, "misconfigured");
  assert.equal((await loadDomain("dom_swept"))!.status, "misconfigured");
  assert.deepEqual((await routableRoutes("prj_1")).map((r) => r.name).sort(), [
    "checked.example.io",
    "swept.example.io",
  ]);
});

test("an extra domain's DNS is checked like any other's, never assumed right", async () => {
  __setDnsResolve4ForTest(async () => [ELSEWHERE_IP]);
  await asUser1(() =>
    ensureExtraDomain("prj_1", "extra.example.io", {
      port: 3000,
      slug: "prj-1",
      ip: SERVER_IP,
      certProvider: "letsencrypt",
    }),
  );
  const [dom] = await loadDomainsForApp("prj_1");
  assert.equal(dom.name, "extra.example.io");
  assert.equal(dom.status, "misconfigured");
  assert.equal(dom.ssl, false, "no certificate is ordered for it yet");
});

test("the router's address, and one an admin typed, are right answers for a server's domains", async () => {
  await db
    .update(serversTable)
    .set({ connectedFrom: ELSEWHERE_IP, behindRouter: true })
    .where(eq(serversTable.id, SERVER_1));
  __setDnsResolve4ForTest(async () => [ELSEWHERE_IP]);
  const home = await asUser1(() => addDomain("prj_1", "home.example.io", {}));
  assert.equal(home.status, "valid");

  const TYPED = "198.51.100.30";
  await db
    .update(serversTable)
    .set({ preferredAddress: TYPED })
    .where(eq(serversTable.id, SERVER_1));
  __setDnsResolve4ForTest(async () => [TYPED]);
  const typed = await asUser1(() => addDomain("prj_1", "typed.example.io", {}));
  assert.equal(typed.status, "valid");
});
