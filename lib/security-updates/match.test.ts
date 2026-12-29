import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import {
  InventoryStatus,
  type WorkloadImage,
} from "../agent/gen/index.deplo.agent.v1";
import { runWithIdentity } from "../auth/request-context";
import { __resetTestDb, __setTestDb } from "../db/client";
import { activities } from "../db/schema/control-plane/activity";
import { appBuild } from "../db/schema/control-plane/apps";
import {
  imageInventories,
  securityFindings,
  securityIgnores,
  workloadImages,
} from "../db/schema/control-plane/security-updates";
import { makeTestDb, type TestDb } from "../db/test-harness";
import {
  seedApp,
  seedPreview,
  seedServer,
  SERVER_1,
} from "../data/app-graph-test-helpers";
import { seedDatabase } from "../data/backup-test-helpers";
import { seedIdentity, TEAM_A, USER_1 } from "../data/identity-test-helpers";
import { saveNotificationChannel } from "../data/notifications";
import { __settleAlertsForTest } from "../notify/dispatch";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import type { AgentConnection } from "../infra/agent-client/connection";
import {
  captureFetch,
  type FetchCapture,
} from "../notify/fetch-capture-test-helpers";
import { matchWorkloads } from "./match";
import { OsvUnavailableError } from "./osv";
import { refreshServer } from "./workloads";
import { storeKev } from "./vuln-cache";

let db: TestDb;
let pg: PGlite;
let capture: FetchCapture | null = null;

const WEB_IMAGE = "sha256:" + "1".repeat(64);
const WEB_IMAGE_2 = "sha256:" + "2".repeat(64);
const PG_IMAGE = "sha256:" + "3".repeat(64);
const TOOL_IMAGE = "sha256:" + "4".repeat(64);
const TOOL_IMAGE_2 = "sha256:" + "5".repeat(64);
const TOOL_CANDIDATE = "sha256:" + "6".repeat(64);
const HOOK = "https://discord.test/hook";

const MINIMIST = "pkg:npm/minimist@1.2.5";
const NEXT = "pkg:npm/next@16.3.5";
const AXIOS = "pkg:npm/axios@1.6.0";
const OPENSSL =
  "pkg:deb/debian/libssl3@3.0.11-1~deb12u2?distro=debian-12.13&upstream=openssl";
const KERNEL = "pkg:deb/debian/linux-libc-dev@6.1.164-1?upstream=linux";

let workloads: WorkloadImage[] = [];
let packagesOf: Record<
  string,
  {
    purl: string;
    location: string;
    buildOnly?: boolean;
    via?: string[];
    direct?: boolean;
  }[]
> = {};
let capabilities: string[] = [];
// What InventoryCandidate finds in a newer build, by the ref it is asked for.
let candidateRefs: string[] = [];
let candidatePurls: string[] = [];
let osvDown = false;
let readStatus = InventoryStatus.INVENTORY_STATUS_OK;

const wl = (o: Partial<WorkloadImage>): WorkloadImage => ({
  projectId: "",
  appId: "",
  service: "web",
  imageRef: "deplo/web:dpl_1",
  imageId: WEB_IMAGE,
  repoDigests: [],
  running: true,
  ...o,
});

const fakeAgent = {
  hello: async () => ({ capabilities }),
  listWorkloadImages: async () => ({ images: workloads }),
  inventoryImage: async (imageId: string) => ({
    status: readStatus,
    error: "",
    distroId: "debian",
    distroVersion: "12.13",
    workingDir: "/app",
    scannerVersion: "1.54.1",
    durationMs: 1,
    packages: (packagesOf[imageId] ?? []).map((p) => ({
      buildOnly: false,
      via: [],
      ...p,
      name: "",
      version: "",
      type: p.purl.startsWith("pkg:npm/") ? "npm" : "",
    })),
  }),
  inventoryCandidate: async (imageRef: string) => {
    candidateRefs.push(imageRef);
    return {
      imageId: TOOL_CANDIDATE,
      result: {
        status: InventoryStatus.INVENTORY_STATUS_OK,
        error: "",
        distroId: "debian",
        distroVersion: "12.13",
        workingDir: "/app",
        scannerVersion: "1.54.1",
        durationMs: 1,
        packages: candidatePurls.map((purl) => ({
          purl,
          location: "/app/node_modules/x/package.json",
          name: "",
          version: "",
          type: "",
        })),
      },
    };
  },
  close() {},
} as unknown as AgentConnection;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const RECORDS: Record<string, unknown> = {
  "GHSA-xvch-5gv4-984h": {
    id: "GHSA-xvch-5gv4-984h",
    modified: "m1",
    aliases: ["CVE-2021-44906"],
    database_specific: { severity: "CRITICAL" },
    affected: [
      {
        package: { ecosystem: "npm", name: "minimist" },
        ranges: [
          { type: "SEMVER", events: [{ introduced: "0" }, { fixed: "1.2.6" }] },
        ],
      },
    ],
  },
  "GHSA-next": {
    id: "GHSA-next",
    modified: "m1",
    database_specific: { severity: "CRITICAL" },
    affected: [
      {
        package: { ecosystem: "npm", name: "next" },
        ranges: [
          {
            type: "SEMVER",
            events: [{ introduced: "0" }, { fixed: "15.5.28" }],
          },
        ],
      },
      {
        package: { ecosystem: "npm", name: "next" },
        ranges: [
          {
            type: "SEMVER",
            events: [{ introduced: "16.0.0" }, { fixed: "16.3.6" }],
          },
        ],
      },
    ],
  },
  "GHSA-axios": {
    id: "GHSA-axios",
    modified: "m1",
    database_specific: { severity: "CRITICAL" },
    affected: [
      {
        package: { ecosystem: "npm", name: "axios" },
        ranges: [
          { type: "SEMVER", events: [{ introduced: "0" }, { fixed: "1.6.1" }] },
        ],
      },
    ],
  },
  "DEBIAN-CVE-2024-5535": {
    id: "DEBIAN-CVE-2024-5535",
    modified: "m1",
    upstream: ["CVE-2024-5535"],
    affected: [
      {
        package: { ecosystem: "Debian:12", name: "openssl" },
        ranges: [
          {
            type: "ECOSYSTEM",
            events: [{ introduced: "0" }, { fixed: "3.0.15-1~deb12u1" }],
          },
        ],
      },
    ],
  },
  "CVE-2024-5535": {
    id: "CVE-2024-5535",
    severity: [
      {
        type: "CVSS_V3",
        score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:H",
      },
    ],
  },
};

function osv(url: string, body: unknown): Response {
  if (url === HOOK) return new Response(null, { status: 204 });
  if (osvDown) return json({}, 503);
  if (url.endsWith("/querybatch")) {
    const { queries } = body as { queries: { package: { name: string } }[] };
    return json({
      results: queries.map((q) =>
        q.package.name === "minimist"
          ? { vulns: [{ id: "GHSA-xvch-5gv4-984h", modified: "m1" }] }
          : q.package.name === "openssl"
            ? { vulns: [{ id: "DEBIAN-CVE-2024-5535", modified: "m1" }] }
            : ["next", "axios"].includes(q.package.name)
              ? { vulns: [{ id: `GHSA-${q.package.name}`, modified: "m1" }] }
              : {},
      ),
    });
  }
  const id = decodeURIComponent(url.split("/vulns/")[1] ?? "");
  return RECORDS[id] ? json(RECORDS[id]) : json({}, 404);
}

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
  await pg.exec(
    `truncate table security_findings, workload_images, image_inventory_packages, image_inventories,
       osv_affected, kev_cves, security_ignores, activities, notification_alerts, notification_channels,
       app_previews, apps, databases, servers, users, teams restart identity cascade;`,
  );
  await seedIdentity(db, {
    users: [{ id: USER_1, teamId: TEAM_A, role: "owner" }],
  });
  await seedServer(db);
  await seedApp(db, { id: "prj_web", slug: "web" });
  await db
    .update(appBuild)
    .set({ buildMethod: "dockerfile" })
    .where(eq(appBuild.appId, "prj_web"));
  await seedApp(db, { id: "prj_idle", slug: "idle" });
  await db
    .update(appBuild)
    .set({ buildMethod: "dockerfile" })
    .where(eq(appBuild.appId, "prj_idle"));
  await seedPreview(db, { id: "prv_1", appId: "prj_web", prNumber: 7 });
  await seedDatabase(db, { id: "db_main", name: "main" });
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    saveNotificationChannel(null, {
      kind: "discord",
      name: "",
      enabled: true,
      url: HOOK,
      target: "",
      emailFrom: "",
      emailProvider: "resend",
      smtpHost: "",
      smtpPort: 587,
      smtpUser: "",
      alerts: ["security_update_available"],
    }),
  );
  await db.delete(activities);
  workloads = [
    wl({ projectId: "prj_web" }),
    wl({ projectId: "prj_idle", running: false }),
    wl({ projectId: "prv_1", appId: "prj_web" }),
    wl({
      projectId: "db_main",
      service: "db",
      imageRef: "postgres:16-alpine",
      imageId: PG_IMAGE,
    }),
    wl({ projectId: "prj_gone" }),
  ];
  packagesOf = {
    [WEB_IMAGE]: [
      { purl: MINIMIST, location: "/app/node_modules/minimist/package.json" },
      { purl: OPENSSL, location: "/var/lib/dpkg/status" },
      { purl: KERNEL, location: "/var/lib/dpkg/status" },
    ],
    [PG_IMAGE]: [{ purl: OPENSSL, location: "/var/lib/dpkg/status" }],
  };
  osvDown = false;
  capabilities = ["image-inventory", "image-inventory.candidate"];
  candidateRefs = [];
  candidatePurls = [];
  __setAgentConnectorForTest(async () => fakeAgent);
  capture = captureFetch((url) => osv(url, capture!.calls.at(-1)?.body));
});

// A late alert must land in the test that sent it, never in the next one.
afterEach(async () => {
  await __settleAlertsForTest();
  capture?.restore();
  capture = null;
});

const hookCalls = () => capture!.calls.filter((c) => c.url === HOOK);
const settle = __settleAlertsForTest;

async function backfill(now = new Date("2026-10-25T10:00:00Z")) {
  await refreshServer(SERVER_1, now);
  await refreshServer(SERVER_1, now);
}

test("refreshServer records team workloads and reads their images", async () => {
  await backfill();
  const rows = await db.select().from(workloadImages);
  assert.deepEqual(
    rows.map((r) => `${r.kind}:${r.workloadId}`).sort(),
    ["app:prj_idle", "app:prj_web", "database:db_main", "preview:prv_1"],
    "a container no team owns is never recorded",
  );
  assert.equal(rows.find((r) => r.kind === "preview")?.appId, "prj_web");
  const inv = await db.select().from(imageInventories);
  assert.deepEqual(inv.map((i) => i.imageId).sort(), [WEB_IMAGE, PG_IMAGE]);
});

test("a full match stores findings with the team's own fix, records Activity and alerts once", async () => {
  await storeKev(["CVE-1999-0001"]);
  await backfill();
  await matchWorkloads("full", new Date("2026-10-25T10:05:00Z"));

  const web = await db
    .select()
    .from(securityFindings)
    .where(eq(securityFindings.workloadId, "prj_web"));
  assert.deepEqual(
    web.map((f) => `${f.packageName}:${f.level}:${f.fix}`).sort(),
    ["minimist:critical:code"],
    "only the app's own dependencies: no system packages, no kernel headers",
  );
  const asked = capture!.calls
    .filter((c) => c.url.endsWith("/querybatch"))
    .flatMap(
      (c) =>
        (c.body as { queries: { package: { ecosystem: string } }[] }).queries,
    )
    .map((q) => q.package.ecosystem);
  assert.ok(
    asked.length > 0 && asked.every((e) => !e.startsWith("Debian")),
    `OSV never hears of a system package: ${asked.join(",")}`,
  );
  const pgFindings = await db
    .select()
    .from(securityFindings)
    .where(eq(securityFindings.workloadId, "db_main"));
  assert.deepEqual(
    pgFindings,
    [],
    "a vendor image's system packages are not the team's",
  );

  const acts = await db.select().from(activities);
  assert.deepEqual(acts.map((a) => a.message).sort(), [
    "Found 1 security update in prj_idle",
    "Found 1 security update in prj_web",
  ]);
  await settle();
  assert.equal(
    hookCalls().length,
    1,
    "one alert, for the running app; never for stopped apps or previews",
  );
  assert.match(
    JSON.stringify(hookCalls()[0].body),
    /Security update for prj_web/,
  );

  await matchWorkloads("full", new Date("2026-10-25T16:10:00Z"));
  await settle();
  assert.equal(hookCalls().length, 1, "a finding alerts once");
  assert.equal(
    (await db.select().from(activities)).length,
    2,
    "nothing new, nothing recorded",
  );
});

test("an attacked flaw in the app's own dependencies says so in its alert", async () => {
  await storeKev(["CVE-2021-44906"]);
  await backfill();
  await matchWorkloads("full", new Date("2026-10-25T10:05:00Z"));
  const [f] = await db
    .select()
    .from(securityFindings)
    .where(eq(securityFindings.workloadId, "prj_web"));
  assert.equal(f.level, "exploited");
  await settle();
  assert.equal(hookCalls().length, 1);
  assert.match(JSON.stringify(hookCalls()[0].body), /already used in attacks/);
});

test("an attacked flaw in a vendor image's system packages is neither stored nor alerted", async () => {
  await storeKev(["CVE-2024-5535"]);
  workloads = [workloads[3]];
  await backfill();
  await matchWorkloads("full", new Date("2026-10-25T10:05:00Z"));
  assert.equal((await db.select().from(securityFindings)).length, 0);
  await settle();
  assert.equal(hookCalls().length, 0);
});

test("OSV down: matching throws and every finding stays as it was", async () => {
  await backfill();
  await matchWorkloads("full", new Date("2026-10-25T10:05:00Z"));
  await settle();
  const beforeRows = await db.select().from(securityFindings);
  osvDown = true;
  await assert.rejects(
    matchWorkloads("full", new Date("2026-10-25T16:10:00Z")),
    OsvUnavailableError,
  );
  assert.equal(
    (await db.select().from(securityFindings)).length,
    beforeRows.length,
  );
});

test("a new image without the flaw resolves it on the light pass", async () => {
  await backfill();
  await matchWorkloads("full", new Date("2026-10-25T10:05:00Z"));
  await settle();
  workloads[0] = wl({ projectId: "prj_web", imageId: WEB_IMAGE_2 });
  packagesOf[WEB_IMAGE_2] = [
    { purl: OPENSSL, location: "/var/lib/dpkg/status" },
  ];
  await backfill(new Date("2026-10-25T11:00:00Z"));
  const res = await matchWorkloads("light", new Date("2026-10-25T11:01:00Z"));
  assert.equal(
    res.workloads,
    1,
    "the light pass only reads the changed workload",
  );
  const web = await db
    .select()
    .from(securityFindings)
    .where(eq(securityFindings.workloadId, "prj_web"));
  assert.deepEqual(web, [], "openssl is the base system's, not the app's");
  const msgs = (await db.select().from(activities)).map((a) => a.message);
  assert.ok(
    msgs.includes("1 security update in prj_web is fixed"),
    msgs.join(" | "),
  );
});

test("an ignored advisory never alerts", async () => {
  const until = "2099-01-01T00:00:00.000Z";
  await db.insert(securityIgnores).values(
    ["GHSA-xvch-5gv4-984h", "DEBIAN-CVE-2024-5535"].map((vulnId, i) => ({
      id: `sig_${i}`,
      teamId: TEAM_A,
      appId: "prj_web",
      vulnId,
      expiresAt: until,
      createdBy: USER_1,
      createdAt: "2026-10-25T09:00:00.000Z",
    })),
  );
  await backfill();
  await matchWorkloads("full", new Date("2026-10-25T10:05:00Z"));
  await settle();
  assert.equal(hookCalls().length, 0);
});

test("rows the narrower rules drop go silently: no fixed line, no alert", async () => {
  await backfill();
  const old = {
    serverId: SERVER_1,
    workloadId: "prj_web",
    service: "web",
    installedVersion: "1",
    firstSeenAt: "2026-10-24T10:00:00.000Z",
  };
  await db.insert(securityFindings).values([
    {
      ...old,
      vulnId: "DEBIAN-CVE-1",
      ecosystem: "Debian:12",
      packageName: "glibc",
      fixedVersion: "2",
      level: "critical",
      fix: "rebuild",
      location: "/var/lib/dpkg/status",
    },
    {
      ...old,
      vulnId: "GHSA-ip",
      ecosystem: "npm",
      packageName: "ip-address",
      fixedVersion: "10.3.1",
      level: "high",
      fix: "deplo",
      location:
        "/mise/installs/node/24/lib/node_modules/npm/node_modules/ip-address/package.json",
    },
  ]);
  await matchWorkloads("full", new Date("2026-10-25T10:05:00Z"));
  const web = await db
    .select()
    .from(securityFindings)
    .where(eq(securityFindings.workloadId, "prj_web"));
  assert.deepEqual(
    web.map((f) => f.packageName),
    ["minimist"],
  );
  const msgs = (await db.select().from(activities)).map((a) => a.message);
  assert.ok(
    msgs.every((m) => !m.includes("fixed")),
    `dropping a row out of scope is not a fix: ${msgs.join(" | ")}`,
  );
});

async function seedToolImage(imageId: string, purls: string[]) {
  workloads = [
    wl({
      projectId: "prj_tool",
      imageRef: "ghcr.io/acme/tool:1",
      imageId,
      repoDigests: ["ghcr.io/acme/tool@sha256:old"],
    }),
  ];
  packagesOf[imageId] = purls.map((purl) => ({
    purl,
    location: `/app/node_modules/${purl.split("/")[1].split("@")[0]}/package.json`,
  }));
  await backfill(new Date("2026-10-25T10:00:00Z"));
  await db.update(workloadImages).set({
    registryStatus: "ok",
    registryDigest: "sha256:new",
  });
}

const toolRows = async () =>
  (await db.select().from(securityFindings))
    .map((f) => `${f.packageName}:${f.fix}`)
    .sort();

test("an image's newer build is read before Update: one update, one alert", async () => {
  await seedApp(db, { id: "prj_tool", slug: "tool" });
  await seedToolImage(TOOL_IMAGE, [NEXT, OPENSSL]);
  await matchWorkloads("full", new Date("2026-10-25T10:05:00Z"));
  assert.deepEqual(
    await toolRows(),
    ["next:unverified"],
    "not read yet: listed, not counted",
  );
  await settle();
  assert.equal(hookCalls().length, 0);

  candidatePurls = ["pkg:npm/next@16.3.6"];
  await refreshServer(SERVER_1, new Date("2026-10-25T10:10:00Z"));
  assert.deepEqual(
    candidateRefs,
    ["ghcr.io/acme/tool@sha256:new"],
    "pulled by digest",
  );
  await matchWorkloads("light", new Date("2026-10-25T10:10:30Z"));
  const rows = await db.select().from(securityFindings);
  assert.deepEqual(
    rows.map((f) => `${f.packageName}:${f.fix}:${f.fixedVersion}`),
    ["next:update:16.3.6"],
    "the newer build has the fix on 16.3.5's own line, never 15.5.28",
  );
  await settle();
  assert.equal(hookCalls().length, 1);
  assert.match(
    JSON.stringify(hookCalls()[0].body),
    /1 security update to apply/,
  );

  await refreshServer(SERVER_1, new Date("2026-10-25T10:15:00Z"));
  assert.equal(
    candidateRefs.length,
    1,
    "a build already read is not pulled again",
  );

  await seedToolImage(TOOL_IMAGE_2, [NEXT, AXIOS]);
  candidatePurls = ["pkg:npm/next@16.3.6", "pkg:npm/axios@1.6.1"];
  await matchWorkloads("full", new Date("2026-10-25T16:10:00Z"));
  await refreshServer(SERVER_1, new Date("2026-10-25T16:15:00Z"));
  await matchWorkloads("light", new Date("2026-10-25T16:15:30Z"));
  assert.deepEqual(await toolRows(), ["axios:update", "next:update"]);
  await settle();
  assert.equal(
    hookCalls().length,
    1,
    "the image was already flagged: a second package in it stays quiet",
  );
});

test("a newer build that keeps the flaw waits on the maintainers and never counts", async () => {
  await seedApp(db, { id: "prj_tool", slug: "tool" });
  await seedToolImage(TOOL_IMAGE, [NEXT]);
  await matchWorkloads("full", new Date("2026-10-25T10:05:00Z"));
  candidatePurls = [NEXT];
  await refreshServer(SERVER_1, new Date("2026-10-25T10:10:00Z"));
  await matchWorkloads("light", new Date("2026-10-25T10:10:30Z"));
  assert.deepEqual(await toolRows(), ["next:upstream"]);
  await settle();
  assert.equal(
    hookCalls().length,
    0,
    "nothing the team can apply, nothing to alert",
  );
});

test("a package only the build uses is listed, never counted; an indirect one says who pulls it in", async () => {
  packagesOf[WEB_IMAGE] = [
    {
      purl: MINIMIST,
      location: "/app/node_modules/minimist/package.json",
      via: ["mkdirp", "mocha-runner"],
    },
    {
      purl: NEXT,
      location: "/app/node_modules/next/package.json",
      buildOnly: true,
    },
  ];
  workloads = [wl({ projectId: "prj_web" })];
  await backfill();
  await matchWorkloads("full", new Date("2026-10-25T10:05:00Z"));
  const rows = await db.select().from(securityFindings);
  assert.deepEqual(
    rows.map((f) => `${f.packageName}:${f.fix}:${f.via}`).sort(),
    ["minimist:code:mkdirp\tmocha-runner", "next:build_only:"],
  );
  await settle();
  assert.equal(hookCalls().length, 1, "only the package that runs alerts");
  assert.match(
    JSON.stringify(hookCalls()[0].body),
    /1 security update to apply/,
  );
});

test("a critical flaw that needs a particular setup is listed as Important and never alerts", async () => {
  const original = RECORDS["GHSA-xvch-5gv4-984h"];
  RECORDS["GHSA-xvch-5gv4-984h"] = {
    ...(original as object),
    severity: [
      {
        type: "CVSS_V4",
        score:
          "CVSS:4.0/AV:N/AC:H/AT:P/PR:N/UI:N/VC:H/VI:H/VA:L/SC:N/SI:N/SA:N",
      },
    ],
  };
  try {
    workloads = [wl({ projectId: "prj_web" })];
    await backfill();
    await matchWorkloads("full", new Date("2026-10-25T10:05:00Z"));
    const rows = await db.select().from(securityFindings);
    assert.deepEqual(
      rows.map((f) => `${f.packageName}:${f.level}:${f.fix}`),
      ["minimist:high:code"],
    );
    await settle();
    assert.equal(hookCalls().length, 0, "an Important update never alerts");
  } finally {
    RECORDS["GHSA-xvch-5gv4-984h"] = original;
  }
});

test("an agent that marks direct packages says which are the app's own; an older one says nothing", async () => {
  packagesOf[WEB_IMAGE] = [
    { purl: MINIMIST, location: "/app/node_modules/minimist/package.json" },
    {
      purl: AXIOS,
      location: "/app/node_modules/axios/package.json",
      direct: true,
    },
  ];
  workloads = [wl({ projectId: "prj_web" })];
  capabilities = ["image-inventory", "image-inventory.deps"];
  await backfill();
  await matchWorkloads("full", new Date("2026-10-25T10:05:00Z"));
  const direct = async () =>
    Object.fromEntries(
      (await db.select().from(securityFindings)).map((f) => [
        f.packageName,
        f.direct,
      ]),
    );
  assert.deepEqual(await direct(), { minimist: null, axios: null });

  capabilities.push("image-inventory.direct");
  readStatus = InventoryStatus.INVENTORY_STATUS_SKIPPED_LOW_MEMORY;
  try {
    await refreshServer(SERVER_1, new Date("2026-10-25T10:10:00Z"));
    await matchWorkloads("full", new Date("2026-10-25T10:12:00Z"));
    assert.deepEqual(
      await direct(),
      { minimist: null, axios: null },
      "a failed second reading leaves the list it had",
    );
  } finally {
    readStatus = InventoryStatus.INVENTORY_STATUS_OK;
  }
  await refreshServer(SERVER_1, new Date(Date.now() + 25 * 60 * 60_000));
  const [inv] = await db
    .select()
    .from(imageInventories)
    .where(eq(imageInventories.imageId, WEB_IMAGE));
  assert.equal(inv.directRead, true, "read once more by the newer agent");
  await matchWorkloads("full", new Date("2026-10-25T10:15:00Z"));
  assert.deepEqual(await direct(), { minimist: false, axios: true });
});
