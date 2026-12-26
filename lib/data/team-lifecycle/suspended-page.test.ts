import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { parse } from "yaml";

import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { addDomain, updateDomain } from "../domains/crud";
import { runWithIdentity } from "../../auth/request-context";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { __setAgentConnectorForTest } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  __resetQueueForTest,
  __setRunnerForTest,
} from "../../deploy/deploy-queue";
import {
  DEFAULT_PANEL_TARGET,
  withPanelRoute,
} from "../../deploy/traefik-stack";
import {
  nginxConf,
  SUSPENDED_PAGE_IMAGE,
  SUSPENDED_PAGE_SERVICE,
  withSuspendedPage,
} from "../../deploy/suspended-page-stack";
import { invalidateFrozen } from "../deplo-move/freeze";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  TRUNCATE_IDENTITY,
} from "../identity-test-helpers";
import {
  seedApp,
  seedServer,
  TRUNCATE_PROJECT_GRAPH,
} from "../app-graph-test-helpers";
import { TRAEFIK_STACK } from "../certificate-test-fixtures";
import { reactivateTeam, suspendTeam } from "./suspension";
import { reactivateApp, suspendApp } from "./app-suspension";
import {
  __resetSuspendedPageForTest,
  __suspendedPageRetriesForTest,
  clearSuspendedPageFor,
  retryPendingSuspendedPages,
  syncAfterLinkUp,
  syncSuspendedPage,
  syncSuspendedPagesSoon,
} from "./suspended-page";

const STAFF = "user_staff";
const T0 = "2026-01-01T00:00:00.000Z";
const PROFILE = Symbol.for("deplo.instance-profile");

let db: TestDb;
let pg: PGlite;
let hosts: Map<string, { yaml: string; applied: number }>;
let refused: Set<string>;
let hang: Map<string, Promise<void>>;
let events: string[];
let noHostOps: Set<string>;
let broken: Set<string>;
let throwing: Set<string>;
let reads: string[];

type Service = { image?: string; labels?: string[]; command?: string[] };
const stack = (serverId: string) =>
  parse(hosts.get(serverId)!.yaml) as {
    services: Record<string, Service>;
  };
const page = (serverId: string) =>
  stack(serverId).services[SUSPENDED_PAGE_SERVICE];
const rules = (serverId: string) =>
  (page(serverId)?.labels ?? []).filter((l) => /\.rule=/.test(l));

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setRunnerForTest(async () => {});
});
after(async () => {
  __resetQueueForTest();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  await pg.exec(`${TRUNCATE_PROJECT_GRAPH}
    truncate table suspension_running, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  invalidateFrozen();
  await seedIdentity(db, {
    users: [
      { id: "user_owner_a", teamId: TEAM_A, role: "owner" },
      { id: STAFF, teamId: TEAM_B, role: "member", isInstanceAdmin: true },
    ],
  });
  hosts = new Map();
  refused = new Set();
  hang = new Map();
  events = [];
  noHostOps = new Set();
  broken = new Set();
  throwing = new Set();
  reads = [];
  delete (globalThis as Record<symbol, unknown>)[PROFILE];
  __resetSuspendedPageForTest();
  for (const id of ["srv_1", "srv_2", "srv_panel"]) {
    await seedServer(db, id);
    hosts.set(id, { yaml: TRAEFIK_STACK, applied: 0 });
  }
  hosts.get("srv_panel")!.yaml = withPanelRoute(TRAEFIK_STACK, {
    domain: "panel.example.com",
    fallbackDomain: null,
    https: true,
    certResolver: "letsencrypt",
    target: DEFAULT_PANEL_TARGET,
  });
  __setAgentConnectorForTest(async (serverId) => {
    const host = hosts.get(serverId)!;
    return {
      hello: async () => ({
        capabilities: noHostOps.has(serverId) ? [] : ["hostops"],
      }),
      hostInfo: async () => {
        reads.push(serverId);
        await hang.get(serverId);
        if (broken.has(serverId)) throw new Error("the agent went away");
        return { traefikComposeYaml: host.yaml };
      },
      traefikConfig: async (req: { composeYaml: string }) => {
        if (throwing.has(serverId)) throw new Error("the link dropped");
        if (refused.has(serverId)) return { ok: false, error: "busy" };
        events.push(`proxy ${serverId}`);
        host.applied++;
        host.yaml = req.composeYaml;
        return { ok: true, error: "", composeYaml: host.yaml };
      },
      stopStack: async () => ({ ok: true, error: "" }),
      startStack: async (key: string) => {
        events.push(`start ${key}`);
        return { ok: true, error: "" };
      },
      readStack: async () => ({ exists: false, yaml: "" }),
      listInstances: async () => [],
      close: () => {},
    } as unknown as AgentConnection;
  });
  await appWithDomain("app_x", TEAM_A, "srv_1", "x.example.com");
  await appWithDomain("app_y", TEAM_A, "srv_2", "y.example.com", "none");
  await appWithDomain("app_z", TEAM_B, "srv_2", "z.example.com");
  await appWithDomain("app_p", TEAM_A, "srv_panel", "p.example.com");
});

async function appWithDomain(
  id: string,
  teamId: string,
  serverId: string,
  name: string,
  certProvider = "letsencrypt",
  reach: { status?: string; ssl?: boolean; pathPrefix?: string } = {},
) {
  await seedApp(db, { id, teamId, serverId, status: "active" });
  await db.insert(domainsTable).values({
    id: `dom_${id}`,
    appId: id,
    name,
    status: reach.status ?? "valid",
    isPrimary: true,
    ssl: reach.ssl ?? certProvider !== "none",
    certProvider,
    pathPrefix: reach.pathPrefix ?? null,
    createdAt: T0,
  });
}

const staff = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: STAFF, teamId: TEAM_B }, fn);

test("a suspension routes its domains to the page on each App's own server, and only them", async () => {
  await staff(() => suspendTeam(TEAM_A));
  await syncSuspendedPagesSoon();

  assert.equal(page("srv_1")!.image, SUSPENDED_PAGE_IMAGE);
  assert.deepEqual(rules("srv_1"), [
    "traefik.http.routers.deplo-suspended-websecure-letsencrypt.rule=Host(`x.example.com`)",
  ]);
  // Plain HTTP, as its own App's router: z belongs to a team that is not suspended.
  assert.deepEqual(rules("srv_2"), [
    "traefik.http.routers.deplo-suspended-web.rule=Host(`y.example.com`)",
  ]);
  assert.ok(!page("srv_2")!.labels!.some((l) => l.includes("tls")));
  // The panel's catch-all already answers for HTTPS on its own proxy.
  assert.equal(page("srv_panel"), undefined);
  assert.equal(hosts.get("srv_panel")!.applied, 0);
});

test("unknown hosts are left as they were: no catch-all, the proxy itself untouched", async () => {
  const before = stack("srv_1").services.traefik;
  await staff(() => suspendTeam(TEAM_A));
  await syncSuspendedPagesSoon();

  assert.deepEqual(stack("srv_1").services.traefik, before);
  assert.deepEqual(Object.keys(stack("srv_1").services).sort(), [
    SUSPENDED_PAGE_SERVICE,
    "traefik",
  ]);
  for (const rule of rules("srv_1"))
    assert.match(
      rule,
      /\.rule=Host\(`[a-z0-9.-]+`\)(?: \|\| Host\(`[a-z0-9.-]+`\))*$/,
    );
});

test("reactivation takes the page off every server", async () => {
  await staff(() => suspendTeam(TEAM_A));
  await syncSuspendedPagesSoon();
  assert.ok(page("srv_1"));

  await staff(() => reactivateTeam(TEAM_A));
  await syncSuspendedPagesSoon();
  assert.equal(page("srv_1"), undefined);
  assert.equal(page("srv_2"), undefined);
  assert.deepEqual(
    stack("srv_1").services,
    (parse(TRAEFIK_STACK) as { services: unknown }).services,
  );
});

test("a domain removed during the suspension leaves no router behind, and a second sync changes nothing", async () => {
  await appWithDomain("app_x2", TEAM_A, "srv_1", "x2.example.com");
  await staff(() => suspendTeam(TEAM_A));
  await syncSuspendedPagesSoon();
  assert.match(rules("srv_1")[0], /x2\.example\.com/);

  await db.delete(domainsTable).where(eq(domainsTable.id, "dom_app_x2"));
  assert.equal(await syncSuspendedPage("srv_1"), "applied");
  assert.deepEqual(rules("srv_1"), [
    "traefik.http.routers.deplo-suspended-websecure-letsencrypt.rule=Host(`x.example.com`)",
  ]);
  assert.equal(await syncSuspendedPage("srv_1"), "unchanged");

  await db.delete(domainsTable).where(eq(domainsTable.id, "dom_app_x"));
  assert.equal(await syncSuspendedPage("srv_1"), "applied");
  assert.equal(page("srv_1"), undefined);
});

test("the container answers 503 with the page, quoted for nginx and compose", () => {
  const conf = nginxConf("<p class='a'>$x\\</p>\n<b>y</b>");
  assert.match(
    conf,
    /return 503 '<p class=\\'a\\'>&#36;x\\\\<\/p> <b>y<\/b>';/,
  );
  assert.match(conf, /add_header x-deplo-offline 1 always;/);
  assert.doesNotMatch(conf, /\$/);

  const yaml = withSuspendedPage(
    TRAEFIK_STACK,
    [{ name: "A.example.com", certProvider: "letsencrypt" }],
    "<p>x</p>",
  );
  const service = (parse(yaml) as { services: Record<string, Service> })
    .services[SUSPENDED_PAGE_SERVICE];
  assert.deepEqual(service.command, [
    "sh",
    "-c",
    `sed -i 's/^worker_processes .*/worker_processes 1;/' /etc/nginx/nginx.conf && printf '%s' "$$DEPLO_PAGE_CONF" > /etc/nginx/conf.d/default.conf && nginx -t && exec nginx -g 'daemon off;'`,
  ]);
  assert.ok(service.labels!.includes("traefik.enable=true"));
  assert.ok(
    service.labels!.some((l) => l.endsWith(".rule=Host(`a.example.com`)")),
  );
  assert.deepEqual(
    (parse(withSuspendedPage(yaml, [], "<p>x</p>")) as { services: unknown })
      .services,
    (parse(TRAEFIK_STACK) as { services: unknown }).services,
  );
});

test("only served domains are routed, so the proxy orders no certificate it cannot get", async () => {
  await appWithDomain(
    "app_new",
    TEAM_A,
    "srv_1",
    "new.example.com",
    undefined,
    {
      status: "pending",
      ssl: false,
    },
  );
  await appWithDomain(
    "app_kept",
    TEAM_A,
    "srv_1",
    "kept.example.com",
    undefined,
    {
      status: "misconfigured",
      ssl: true,
    },
  );
  await staff(() => suspendTeam(TEAM_A));
  await syncSuspendedPagesSoon();
  assert.deepEqual(rules("srv_1"), [
    "traefik.http.routers.deplo-suspended-websecure-letsencrypt.rule=Host(`kept.example.com`) || Host(`x.example.com`)",
  ]);
});

test("reactivation clears its servers before its Apps start, and retries one that refused", async () => {
  await staff(() => suspendTeam(TEAM_A));
  await syncSuspendedPagesSoon();
  assert.ok(page("srv_1") && page("srv_2"));
  refused.add("srv_2");
  hang.set("srv_1", new Promise((done) => setTimeout(done, 200)));
  events = [];

  await staff(() => reactivateTeam(TEAM_A));
  assert.equal(page("srv_1"), undefined);
  assert.ok(page("srv_2"), "the refusing server still shows it");
  const firstStart = events.findIndex((e) => e.startsWith("start "));
  assert.ok(firstStart > events.indexOf("proxy srv_1"), events.join(", "));

  refused.delete("srv_2");
  await retryPendingSuspendedPages();
  assert.equal(page("srv_2"), undefined);
});

test("a server that does not answer holds reactivation back for a bounded time only", async () => {
  await staff(() => suspendTeam(TEAM_A));
  await syncSuspendedPagesSoon();
  let answer!: () => void;
  hang.set("srv_2", new Promise((done) => (answer = done)));
  await pg.query(`update teams set suspended_at = null where id = $1`, [
    TEAM_A,
  ]);

  const t0 = Date.now();
  await clearSuspendedPageFor(TEAM_A, 100);
  assert.ok(Date.now() - t0 < 2_000);
  assert.equal(page("srv_1"), undefined);
  assert.ok(page("srv_2"));

  answer();
  for (let i = 0; i < 100 && page("srv_2"); i++)
    await new Promise((done) => setTimeout(done, 20));
  assert.equal(page("srv_2"), undefined);
});

test("an agent without host operations is said once and never retried", async () => {
  const warn = mock.method(console, "warn", () => {});
  try {
    noHostOps.add("srv_2");
    await staff(() => suspendTeam(TEAM_A));
    await syncSuspendedPagesSoon();
    await syncSuspendedPagesSoon();
    assert.ok(page("srv_1"));
    assert.deepEqual(__suspendedPageRetriesForTest(), {});
    const said = warn.mock.calls.filter((c) =>
      String(c.arguments[0]).includes("srv_2"),
    );
    assert.equal(said.length, 1);
  } finally {
    warn.mock.restore();
  }
});

test("a refusing proxy is retried from 30 s, doubling to 10 min, and its link-up starts over", async () => {
  await staff(() => suspendTeam(TEAM_A));
  await syncSuspendedPagesSoon();
  refused.add("srv_1");
  await staff(() => reactivateTeam(TEAM_A));
  const delays = [__suspendedPageRetriesForTest().srv_1];
  for (let i = 0; i < 6; i++) {
    await retryPendingSuspendedPages();
    delays.push(__suspendedPageRetriesForTest().srv_1);
  }
  assert.deepEqual(
    delays.map((ms) => ms / 1000),
    [30, 60, 120, 240, 480, 600, 600],
  );

  await syncAfterLinkUp("srv_1");
  assert.equal(__suspendedPageRetriesForTest().srv_1, 30_000);
  refused.delete("srv_1");
  await retryPendingSuspendedPages();
  assert.deepEqual(__suspendedPageRetriesForTest(), {});
  assert.equal(page("srv_1"), undefined);
});

test("with nothing suspended, a server is read at its first link-up after a start and never again", async () => {
  const servers = ["srv_1", "srv_2", "srv_panel"];
  for (const id of servers) await syncAfterLinkUp(id);
  assert.deepEqual(reads, servers);
  for (const id of servers) await syncAfterLinkUp(id);
  assert.deepEqual(reads, servers);
  assert.deepEqual(__suspendedPageRetriesForTest(), {});
});

test("a link-up reads a server that serves a suspended domain or owes a change", async () => {
  await syncAfterLinkUp("srv_2");
  await staff(() => suspendApp("app_x"));
  await syncSuspendedPagesSoon();
  reads = [];
  await syncAfterLinkUp("srv_1");
  await syncAfterLinkUp("srv_2");
  assert.deepEqual(reads, ["srv_1"]);

  refused.add("srv_1");
  await staff(() => reactivateApp("app_x"));
  assert.ok(page("srv_1"));
  refused.delete("srv_1");
  await syncAfterLinkUp("srv_1");
  assert.equal(page("srv_1"), undefined);
});

for (const profile of ["standard", "hosting"])
  test(`${profile}: a page left from before a restart goes at the server's first link-up, even if the proxy drops the call`, async () => {
    await staff(() => suspendTeam(TEAM_A));
    await syncSuspendedPagesSoon();
    await pg.query(`update teams set suspended_at = null where id = $1`, [
      TEAM_A,
    ]);
    __resetSuspendedPageForTest();
    (globalThis as Record<symbol, unknown>)[PROFILE] = profile;

    throwing.add("srv_1");
    await syncAfterLinkUp("srv_1");
    assert.ok(page("srv_1"), "the customer still reads the suspended page");
    assert.equal(__suspendedPageRetriesForTest().srv_1, 30_000);

    throwing.delete("srv_1");
    await retryPendingSuspendedPages();
    assert.equal(page("srv_1"), undefined);
    assert.deepEqual(__suspendedPageRetriesForTest(), {});

    reads = [];
    await syncAfterLinkUp("srv_1");
    assert.deepEqual(reads, [], "read once per start");
  });

test("a proxy that throws on reactivation is retried like one that refuses", async () => {
  await staff(() => suspendTeam(TEAM_A));
  await syncSuspendedPagesSoon();
  throwing.add("srv_1");
  await staff(() => reactivateTeam(TEAM_A));
  assert.equal(__suspendedPageRetriesForTest().srv_1, 30_000);
  throwing.delete("srv_1");
  await syncAfterLinkUp("srv_1");
  assert.equal(page("srv_1"), undefined);
});

const rule = (serverId: string, path: string) =>
  rules(serverId)
    .find((l) => l.includes(path))!
    .split(".rule=")[1];

test("a suspended App on a path leaves the App on the rest of the domain alone", async () => {
  await appWithDomain("app_api", TEAM_A, "srv_1", "shop.example.com", "none", {
    pathPrefix: "/api",
  });
  await appWithDomain("app_root", TEAM_A, "srv_1", "shop.example.com", "none");
  await staff(() => suspendApp("app_api"));
  await syncSuspendedPagesSoon();
  assert.deepEqual(
    rules("srv_1").map((l) => l.split(".rule=")[1]),
    ["(Host(`shop.example.com`)) && PathPrefix(`/api`)"],
  );
});

test("a suspended App on the root leaves the active paths of its domain alone, and only those", async () => {
  const on = (id: string, pathPrefix?: string, serverId = "srv_1") =>
    appWithDomain(id, TEAM_A, serverId, "shop.example.com", "none", {
      pathPrefix,
    });
  await on("app_root");
  await on("app_api", "/api");
  await on("app_docs", "/docs");
  await on("app_v2", "/api/v2");
  await staff(() => suspendApp("app_root"));
  await staff(() => suspendApp("app_v2"));
  await syncSuspendedPagesSoon();
  assert.equal(
    rule("srv_1", "!PathPrefix"),
    "(Host(`shop.example.com`)) && !PathPrefix(`/api`) && !PathPrefix(`/docs`)",
  );
  // Suspended under an active path: its own router, which nothing excludes.
  assert.ok(
    rules("srv_1").some((l) =>
      l.endsWith("(Host(`shop.example.com`)) && PathPrefix(`/api/v2`)"),
    ),
  );

  // A new path of an active App is followed: nothing else changed.
  await staff(() => reactivateApp("app_v2"));
  await syncSuspendedPagesSoon();
  assert.equal(
    rule("srv_1", "!PathPrefix"),
    "(Host(`shop.example.com`)) && !PathPrefix(`/api`) && !PathPrefix(`/api/v2`) && !PathPrefix(`/docs`)",
  );

  // The whole team suspended: every path reads the page.
  await staff(() => suspendTeam(TEAM_A));
  await syncSuspendedPagesSoon();
  assert.ok(!rules("srv_1").some((l) => l.includes("!PathPrefix")));
});

test("an active path is left alone whatever its domain row says it serves", async () => {
  await appWithDomain("app_root", TEAM_A, "srv_1", "shop.example.com", "none");
  await appWithDomain(
    "app_plain",
    TEAM_A,
    "srv_1",
    "shop.example.com",
    "none",
    { pathPrefix: "/plain", status: "misconfigured", ssl: false },
  );
  await staff(() => suspendApp("app_root"));
  await syncSuspendedPagesSoon();
  assert.equal(
    rule("srv_1", "shop"),
    "(Host(`shop.example.com`)) && !PathPrefix(`/plain`)",
  );
});

test("a path added or changed on a suspended host is followed at once, and no other host asks", async () => {
  await appWithDomain("app_root", TEAM_A, "srv_1", "shop.example.com", "none");
  await appWithDomain("app_shop", TEAM_A, "srv_1", "own.example.com", "none");
  await staff(() => suspendApp("app_root"));
  await syncSuspendedPagesSoon();
  const owner = <T>(fn: () => Promise<T>) =>
    runWithIdentity({ userId: "user_owner_a", teamId: TEAM_A }, fn);

  reads = [];
  await owner(() => addDomain("app_shop", "free.example.com"));
  await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(reads, []);

  const follows = async (path: string) => {
    for (let i = 0; i < 100 && !rule("srv_1", "shop").includes(path); i++)
      await new Promise((done) => setTimeout(done, 20));
    assert.equal(
      rule("srv_1", "shop"),
      `(Host(\`shop.example.com\`)) && !PathPrefix(\`${path}\`)`,
    );
  };
  const added = await owner(() =>
    addDomain("app_shop", "shop.example.com", { pathPrefix: "/shop" }),
  );
  await follows("/shop");
  await owner(() => updateDomain(added.id, { pathPrefix: "/store" }));
  await follows("/store");
});

test("on the panel's server a suspended App never takes over an active one's domain", async () => {
  await appWithDomain("app_api", TEAM_A, "srv_panel", "s.example.com", "none", {
    pathPrefix: "/api",
  });
  await appWithDomain("app_root", TEAM_A, "srv_panel", "s.example.com", "none");
  await staff(() => suspendApp("app_root"));
  await syncSuspendedPagesSoon();
  assert.equal(rules("srv_panel").length, 1);
  assert.match(
    rules("srv_panel")[0],
    /=\(Host\(`s\.example\.com`\)\) && !PathPrefix\(`\/api`\)$/,
  );
});

test("on the panel's server only a plain HTTP address needs the page: the catch-all answers on HTTPS", async () => {
  await appWithDomain("app_h", TEAM_A, "srv_panel", "h.example.com", "none");
  await staff(() => suspendTeam(TEAM_A));
  await syncSuspendedPagesSoon();
  assert.deepEqual(rules("srv_panel"), [
    "traefik.http.routers.deplo-suspended-web.rule=Host(`h.example.com`)",
  ]);
  await staff(() => reactivateTeam(TEAM_A));
  assert.equal(page("srv_panel"), undefined);
});

test("a suspended App's domains get the page on its server, its team's other Apps keep theirs", async () => {
  await staff(() => suspendApp("app_x"));
  await syncSuspendedPagesSoon();
  assert.deepEqual(rules("srv_1"), [
    "traefik.http.routers.deplo-suspended-websecure-letsencrypt.rule=Host(`x.example.com`)",
  ]);
  assert.equal(page("srv_2"), undefined);

  events = [];
  await staff(() => reactivateApp("app_x"));
  assert.equal(page("srv_1"), undefined);
  const firstStart = events.findIndex((e) => e.startsWith("start "));
  assert.ok(firstStart > events.indexOf("proxy srv_1"), events.join(", "));
});
