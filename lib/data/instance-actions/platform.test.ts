import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import type { ReadServerLogRequest } from "../../agent/gen/server_logs";
import { encryptSecret } from "../../crypto";
import { activities } from "../../db/schema/control-plane/activity";
import { users } from "../../db/schema/control-plane/identity";
import {
  instanceBranding,
  instanceSettings,
} from "../../db/schema/control-plane/instance";
import { serverIpAddresses } from "../../db/schema/control-plane/network";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  ACCESS_LOG_CAPABILITY,
  EGRESS_LOG_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { setStoredPublicBaseUrl } from "../../public-url";
import { seedApp, seedServer } from "../app-graph-test-helpers";
import { seedIdentity, TEAM_A, USER_1 } from "../identity-test-helpers";
import { fakeCatalog } from "./catalog-test-helpers";
import { assertOnlyItsBadge, runner } from "./gate-test-helpers";
import { seedProfile } from "./instance-test-helpers";
import { platformActions } from "./platform";

const ANNA = { id: USER_1, name: "Anna" };
const EMAIL = "anna@acme.com";
const KEY = "re_never_answered";
const IP = "203.0.113.20";
const AT = "2026-12-20T10:00:00.000Z";
const run = runner(platformActions);
/** A log is read in two windows: the row is in one of them. */
const within = <T>(q: ReadServerLogRequest, row: T): T[] =>
  q.sinceUnixMs <= Date.parse(AT) && Date.parse(AT) <= q.untilUnixMs
    ? [row]
    : [];
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;

let db: TestDb;
let pg: PGlite;
let mails: Record<string, unknown>[] = [];
let down = false;
let path = "/login";
const compose = (extra: string) =>
  `services:\n  web:\n    image: acme/web:1\n${extra}`;
const catalog = fakeCatalog({
  plain: {},
  ports: { compose: compose('    ports: ["5432:5432"]\n') },
  keyed: {
    inputs: [
      { env: "API_KEY", label: "API key", help: "Your key.", secret: true },
      { env: "REGION", label: "Region", help: "Where it runs." },
    ],
  },
});
const catalogFetch = globalThis.fetch;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  setStoredPublicBaseUrl("https://panel.acme.com/");
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (!url.startsWith("https://api.resend.com/"))
      return catalogFetch(url, init);
    mails.push(JSON.parse(String(init!.body)));
    return Response.json({ id: "mail_1" });
  }) as typeof fetch;
  __setAgentConnectorForTest(async (serverId) => {
    if (down && serverId === "srv_2") throw new Error("offline");
    return {
      hello: async () => ({
        capabilities: [EGRESS_LOG_CAPABILITY, ACCESS_LOG_CAPABILITY],
      }),
      readConnectionLog: async (q: ReadServerLogRequest) => ({
        rows: within(q, {
          unixMs: Date.parse(AT),
          appId: "prj_web",
          slug: "web",
          network: `deplo-team-${TEAM_A}`,
          protocol: "tcp",
          sourceIp: "172.20.0.4",
          sourcePort: 40000,
          egressIp: IP,
          destinationIp: "198.51.100.7",
          destinationPort: 22,
          container: "web-1",
        }),
        nextCursor: "",
        gap: serverId === "srv_1",
        windowEnd: true,
      }),
      readAccessLog: async (q: ReadServerLogRequest) => ({
        rows: within(q, {
          unixMs: Date.parse(AT),
          host: "shop.acme.com",
          method: "GET",
          path,
          status: 200,
          clientIp: "198.51.100.8",
          router: "",
        }),
        nextCursor: "",
        gap: false,
        windowEnd: true,
      }),
      close() {},
    } as unknown as AgentConnection;
  });
});
after(async () => {
  catalog.restore();
  setStoredPublicBaseUrl(null);
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  mails = [];
  down = false;
  path = "/login";
  await truncateAll(pg);
  await seedProfile("hosting");
  await seedIdentity(db);
  await db.update(users).set({ email: EMAIL }).where(eq(users.id, USER_1));
});

const emailOn = async () => {
  await db.update(instanceSettings).set({
    emailProvider: "resend",
    emailSecretEnc: encryptSecret(KEY),
  });
  await db.insert(instanceBranding).values({
    id: "default",
    name: "Acme Cloud",
    senderAddress: "hello@acme.com",
    updatedAt: AT,
  });
};

test("every platform action refuses whoever is not on its own badge", () =>
  assertOnlyItsBadge(platformActions, { admin: USER_1, teamId: TEAM_A }));

test("templates.read says which variants publish ports, what they ask, and what of it is secret", async () => {
  const all = await run("templates.read", {});
  assert.deepEqual(
    all.map((t) => [t.slug, t.variants[0]!.publishesPorts]),
    [
      ["plain", false],
      ["ports", true],
      ["keyed", false],
    ],
  );
  assert.deepEqual(all[2]!.variants[0]!.inputs, [
    { env: "API_KEY", label: "API key", help: "Your key.", secret: true },
    { env: "REGION", label: "Region", help: "Where it runs.", secret: false },
  ]);
  const asked = catalog.asked.length;
  assert.deepEqual(await run("templates.read", { templateSlug: "ports" }), [
    all[1],
  ]);
  assert.equal(catalog.asked.length, asked + 1, "the compose is remembered");
  await assert.rejects(
    run("templates.read", { templateSlug: "nothing" }),
    code("NOT_FOUND"),
  );
});

test("a compose the catalog does not give is UNAVAILABLE, never a false", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 3_600_000 });
  catalog.down.add("/files/ports/default/docker-compose.yml");
  try {
    await assert.rejects(
      run("templates.read", { templateSlug: "ports" }),
      code("UNAVAILABLE"),
    );
  } finally {
    catalog.down.clear();
  }
});

test("abuse.search answers whose it was, who did not answer, and writes who searched", async (t) => {
  t.mock.method(console, "warn", () => {});
  await seedServer(db, "srv_1", { provisioned: true });
  await seedServer(db, "srv_2", { provisioned: true });
  await seedApp(db, { id: "prj_web", slug: "web" });
  await db.insert(serverIpAddresses).values(
    ["srv_1", "srv_2"].map((serverId) => ({
      serverId,
      address: IP,
      kind: "shared",
      createdAt: AT,
    })),
  );
  down = true;
  const query = { ip: IP, at: AT, windowMinutes: 15 };
  assert.deepEqual(await run("abuse.search", query, ANNA), {
    matches: [
      {
        teamId: TEAM_A,
        teamName: "alpha",
        nowTeamId: null,
        nowTeamName: null,
        appId: "prj_web",
        name: "prj_web",
        ownerToday: false,
        address: "shared",
        since: null,
        until: null,
        rows: [
          {
            kind: "connection",
            at: AT,
            serverName: "srv_1",
            protocol: "tcp",
            sourceIp: "172.20.0.4",
            sourcePort: 40000,
            destinationIp: "198.51.100.7",
            destinationPort: 22,
            egressIp: IP,
            container: "web-1",
            network: `deplo-team-${TEAM_A}`,
          },
        ],
      },
    ],
    searched: 2,
    unreachable: [
      { serverId: "srv_2", serverName: "srv_2", reason: "offline" },
    ],
    incomplete: [{ serverId: "srv_1", serverName: "srv_1" }],
    lost: [],
    trimmed: [],
    unseen: [],
    addedLater: [],
    truncated: false,
  });
  const visits = await run("abuse.search", { ...query, host: "shop.acme.com" });
  assert.deepEqual(visits.matches[0]!.rows, [
    {
      kind: "visit",
      at: AT,
      serverName: "srv_1",
      host: "shop.acme.com",
      method: "GET",
      path: "/login",
      status: 200,
      clientIp: "198.51.100.8",
      router: "",
    },
  ]);
  path = `/\n${"a".repeat(5000)}`;
  const long = await run("abuse.search", { ...query, host: "shop.acme.com" });
  const [row] = long.matches[0]!.rows;
  assert.ok(row!.kind === "visit" && /^\/\?a{498}$/.test(row.path));
  const said = await db.select().from(activities);
  assert.deepEqual(
    said
      .slice(0, 2)
      .map((a) => [a.messageKey, a.actor, a.actorUserId, a.actorExtension]),
    [
      ["instance.networkLogSearch", "Anna", USER_1, "hosting"],
      ["instance.networkLogSearch", "hosting", null, "hosting"],
    ],
  );
});

test("email.send reaches a user, refuses anyone else, and says when email is off", async () => {
  const mail = (to: string) =>
    run("email.send", { to, subject: "Your invoice", text: "Hello" }, ANNA);
  await assert.rejects(
    mail(EMAIL),
    (e: Error) =>
      code("UNAVAILABLE")(e) && /Email sending is off/.test(e.message),
  );
  await emailOn();
  await assert.rejects(mail("stranger@example.com"), code("BAD_INPUT"));
  assert.equal(mails.length, 0);
  assert.equal(await mail(EMAIL.toUpperCase()), null);
  assert.match(JSON.stringify(mails), /Your invoice/);
});

test("hosting.settings.write changes only the fields given, and answers what is set", async () => {
  const read = () => run("hosting.settings.write", { op: "read" });
  const first = await read();
  assert.deepEqual(first, {
    graceDays: 7,
    connectionLogDays: first.connectionLogDays,
    accessLogDays: first.accessLogDays,
    cpuOvercommit: 4,
    notApplied: [],
    panelUrl: "https://panel.acme.com",
    brandSet: false,
    appsZoneSet: false,
    emailSet: false,
  });
  const write = (fields: object) =>
    run("hosting.settings.write", { op: "write", ...fields });
  assert.deepEqual(await write({ graceDays: 14 }), { ...first, graceDays: 14 });
  assert.deepEqual(await write({ accessLogDays: 3, cpuOvercommit: 2 }), {
    ...first,
    graceDays: 14,
    accessLogDays: 3,
    cpuOvercommit: 2,
  });
  await emailOn();
  await db
    .update(instanceSettings)
    .set({ generatedDomainZone: "apps.acme.com" });
  const last = await read();
  assert.deepEqual(
    [last.brandSet, last.appsZoneSet, last.emailSet],
    [true, true, true],
  );
  assert.doesNotMatch(JSON.stringify(last), new RegExp(KEY));
});
