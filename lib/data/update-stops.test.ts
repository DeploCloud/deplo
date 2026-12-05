import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import type { GraphQLObjectType } from "graphql";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { runWithIdentity } from "../auth/request-context";
import {
  captureFetch,
  type FetchCapture,
} from "../notify/fetch-capture-test-helpers";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import { CONTROL_PLANE_UPDATE_CAPABILITY } from "../infra/agent-client/hello-capabilities";
import { deploUpdateAlert } from "../notify/maintenance";
import { DEPLO_VERSION } from "../version";
import { schema } from "../graphql/schema";
import {
  seedIdentity,
  TRUNCATE_IDENTITY,
  TEAM_A,
} from "./identity-test-helpers";
import { seedServerRow } from "./infra-test-helpers";
import {
  __resetThisReleaseForTest,
  __setThisReleaseForTest,
} from "./update-stops/decision";
import {
  applyDeploUpdate,
  getUpdateInfo,
  listDeploReleases,
  readUpdateInfo,
} from "./updates";
import { setCanaryReleases as writeCanary } from "./release-channel";

const setCanaryReleases = async (on: boolean) => {
  await writeCanary(on);
  return getUpdateInfo();
};

let db: TestDb;
let pg: PGlite;

const ADMIN = "admin1";
const MEMBER = "member2";
const HOST_IP = "192.0.2.77";

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetThisReleaseForTest();
  __setAgentConnectorForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  // The running release is not a stop unless a test says so: its own condition is judged elsewhere.
  __setThisReleaseForTest({ updateStop: false });
  await pg.exec(
    `${TRUNCATE_IDENTITY} truncate table passed_update_stops, servers, github_cache, github_limits restart identity cascade;`,
  );
  await seedIdentity(db, {
    users: [
      { id: ADMIN, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
      { id: MEMBER, teamId: TEAM_A, role: "member", isInstanceAdmin: false },
    ],
  });
});

const asAdmin = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: ADMIN, teamId: TEAM_A }, fn);
const asMember = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: MEMBER, teamId: TEAM_A }, fn);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

type Declared =
  | { updateStop?: boolean; requiresStop?: string; securityFloor?: string }
  | number;
const STOP: Declared = { updateStop: true };

// A mocked GitHub: the newest stable, the published releases, and what each tag's package.json declares.
// deplo.build serves the same list when `site` is up, without the packages named in `siteMissing`.
async function github(feed: {
  latest: string;
  published?: string[];
  listed?: string[];
  declares?: Record<string, Declared>;
  site?: "up" | "down";
  siteMissing?: string[];
}): Promise<FetchCapture> {
  // A new GitHub, so nothing the last one answered is still saved.
  await pg.exec("TRUNCATE github_cache");
  const published = new Set([feed.latest, ...(feed.published ?? [])]);
  const listed = feed.listed ?? [...published];
  return captureFetch((url) => {
    if (url.startsWith("https://deplo.build/")) {
      if (feed.site !== "up")
        return new Response("", { status: feed.site === "down" ? 503 : 404 });
      return json({
        latest: `v${feed.latest}`,
        releases: [...new Set([...listed, ...published])].map((v) => {
          const d = feed.declares?.[v];
          const pkg =
            typeof d === "number" || feed.siteMissing?.includes(v)
              ? {}
              : {
                  package: {
                    version: v,
                    deplo: d && { agentMin: "0.4.0", ...d },
                  },
                };
          return { tag_name: `v${v}`, prerelease: v.includes("-"), ...pkg };
        }),
      });
    }
    const raw = url.match(
      /raw\.githubusercontent\.com\/.+\/v([^/]+)\/package\.json$/,
    );
    if (raw) {
      const d = feed.declares?.[raw[1]];
      if (typeof d === "number") return new Response("", { status: d });
      return json(
        d ? { name: "deplo", deplo: { agentMin: "0.4.0", ...d } } : {},
      );
    }
    const tag = url.match(/\/releases\/tags\/v([^/?]+)$/);
    if (tag)
      return published.has(tag[1])
        ? json({ tag_name: `v${tag[1]}`, html_url: `u-${tag[1]}` })
        : json({ message: "Not Found" }, 404);
    if (url.includes("/releases/latest"))
      return json({ tag_name: `v${feed.latest}`, html_url: "latest" });
    return json(
      listed.map((v) => ({ tag_name: `v${v}`, prerelease: v.includes("-") })),
    );
  });
}

test("below a stop the newest release requires, Update installs the stop and says why", async () => {
  const capture = await github({
    latest: "99.1.0",
    published: ["99.0.0"],
    declares: {
      "99.1.0": { requiresStop: "99.0.0" },
      "99.0.0": { updateStop: true },
    },
  });
  try {
    const info = await asAdmin(getUpdateInfo);
    assert.equal(info.latest, "v99.1.0");
    assert.equal(info.updateAvailable, true);
    assert.equal(info.next, "v99.0.0");
    assert.equal(info.nextIsStop, true);
    assert.equal(
      info.stop?.reason,
      "Deplo v99.1.0 has to come after v99.0.0, so Update installs v99.0.0 first.",
    );
  } finally {
    capture.restore();
  }
});

const STOP_CHAIN = {
  latest: "99.1.0",
  published: ["99.0.0"],
  declares: {
    "99.1.0": { requiresStop: "99.0.0" },
    "99.0.0": STOP,
  },
};
const asked = (capture: FetchCapture, host: string) =>
  capture.calls.filter((c) => new URL(c.url).hostname === host).length;

test("deplo.build's list answers the whole check, and GitHub is never asked", async () => {
  const capture = await github({ ...STOP_CHAIN, site: "up" });
  try {
    const info = await asAdmin(getUpdateInfo);
    assert.equal(info.latest, "v99.1.0");
    assert.equal(info.next, "v99.0.0");
    assert.equal(capture.calls.length, 1);
    assert.equal(asked(capture, "deplo.build"), 1);
  } finally {
    capture.restore();
  }
});

test("while deplo.build does not answer, GitHub does, and the check asks deplo.build once", async () => {
  const capture = await github({ ...STOP_CHAIN, site: "down" });
  try {
    const info = await asAdmin(getUpdateInfo);
    assert.equal(info.next, "v99.0.0");
    assert.equal(info.error, undefined);
    assert.equal(asked(capture, "deplo.build"), 1);
    assert.ok(asked(capture, "api.github.com") > 0);
  } finally {
    capture.restore();
  }
});

test("a package.json deplo.build could not read is read off the release's tag", async () => {
  const capture = await github({
    ...STOP_CHAIN,
    site: "up",
    siteMissing: ["99.0.0"],
  });
  try {
    const info = await asAdmin(getUpdateInfo);
    assert.equal(info.next, "v99.0.0");
    assert.equal(info.nextIsStop, true);
    assert.equal(asked(capture, "raw.githubusercontent.com"), 1);
    assert.equal(asked(capture, "api.github.com"), 0);
  } finally {
    capture.restore();
  }
});

test("Update installs the stop on the machine Deplo runs on, not the newest release", async () => {
  const prevIp = process.env.DEPLO_SERVER_IP;
  process.env.DEPLO_SERVER_IP = HOST_IP;
  await seedServerRow(db, {
    id: "srv_host",
    name: "host",
    ip: HOST_IP,
    deploHost: true,
  });
  const installed: string[] = [];
  __setAgentConnectorForTest(
    async () =>
      ({
        hello: async () => ({
          capabilities: [CONTROL_PLANE_UPDATE_CAPABILITY],
        }),
        updateControlPlane: async (req: { version: string }) => {
          installed.push(req.version);
          return { ok: true, logPath: "/var/log/deplo-update.log", error: "" };
        },
        close: () => {},
      }) as unknown as Awaited<
        ReturnType<typeof import("../infra/agent-client/connect").openAgent>
      >,
  );
  const capture = await github({
    latest: "99.1.0",
    published: ["99.0.0"],
    declares: { "99.1.0": { requiresStop: "99.0.0" }, "99.0.0": STOP },
  });
  try {
    const started = await asAdmin(applyDeploUpdate);
    assert.equal(started.version, "99.0.0");
    assert.deepEqual(installed, ["99.0.0"]);
  } finally {
    capture.restore();
    __setAgentConnectorForTest();
    if (prevIp === undefined) delete process.env.DEPLO_SERVER_IP;
    else process.env.DEPLO_SERVER_IP = prevIp;
  }
});

test("a chain of stops is walked back to the oldest one not passed", async () => {
  const capture = await github({
    latest: "99.2.0",
    published: ["99.1.0", "99.0.0"],
    declares: {
      "99.2.0": { requiresStop: "99.1.0" },
      "99.1.0": { updateStop: true, requiresStop: "99.0.0" },
      "99.0.0": { updateStop: true },
    },
  });
  try {
    const info = await asAdmin(getUpdateInfo);
    assert.equal(info.next, "v99.0.0");
    assert.equal(info.nextIsStop, true);
    assert.match(
      info.stop?.reason ?? "",
      /Deplo v99\.2\.0 has to come after v99\.0\.0/,
    );
  } finally {
    capture.restore();
  }
});

test("a stop older than the release list is still found by its own tag", async () => {
  const capture = await github({
    latest: "99.0.0",
    published: ["99.1.0-canary.40"],
    listed: Array.from({ length: 20 }, (_, i) => `99.1.0-canary.${40 - i}`),
    declares: {
      "99.1.0-canary.40": { requiresStop: "99.0.0" },
      "99.0.0": STOP,
    },
  });
  try {
    const info = await asAdmin(() => setCanaryReleases(true));
    assert.equal(info.latest, "v99.1.0-canary.40");
    assert.equal(info.next, "v99.0.0");
  } finally {
    capture.restore();
  }
});

test("canary releases follow the same rules: a canary can require a canary stop", async () => {
  const capture = await github({
    latest: "99.0.0",
    published: ["99.1.0-canary.2", "99.1.0-canary.1"],
    declares: {
      "99.1.0-canary.2": { requiresStop: "99.1.0-canary.1" },
      "99.1.0-canary.1": { updateStop: true },
    },
  });
  try {
    const info = await asAdmin(() => setCanaryReleases(true));
    assert.equal(info.latest, "v99.1.0-canary.2");
    assert.equal(info.next, "v99.1.0-canary.1");
    assert.equal(info.nextIsStop, true);
  } finally {
    capture.restore();
  }
});

test("a stop that is not published offers nothing rather than the newest", async () => {
  const capture = await github({
    latest: "99.1.0",
    declares: { "99.1.0": { requiresStop: "99.0.0" }, "99.0.0": STOP },
  });
  try {
    const info = await asAdmin(getUpdateInfo);
    assert.equal(info.updateAvailable, false);
    assert.equal(info.next, null);
    assert.match(info.error ?? "", /v99\.0\.0, which is not published/);
  } finally {
    capture.restore();
  }
});

test("a required release that is not an update stop offers nothing, since no instance could pass it", async () => {
  const notAStop = (stop: string) =>
    github({
      latest: "99.1.0",
      published: ["99.0.0"],
      declares: { "99.1.0": { requiresStop: stop }, "99.0.0": {} },
    });
  for (const stop of ["99.0.0", DEPLO_VERSION]) {
    const capture = await notAStop(stop);
    try {
      const info = await asAdmin(getUpdateInfo);
      assert.equal(info.next, null, stop);
      assert.equal(info.updateAvailable, false, stop);
      assert.equal(info.stop, null, stop);
      assert.equal(
        info.error,
        `Deplo v99.1.0 has to come after v${stop}, which can't get Deplo ready for it.`,
      );
    } finally {
      capture.restore();
    }
  }
});

test("when what the newest release needs cannot be read, Update offers nothing", async () => {
  const capture = await github({
    latest: "99.1.0",
    declares: { "99.1.0": 503 },
  });
  try {
    const info = await asAdmin(getUpdateInfo);
    assert.equal(info.latest, "v99.1.0");
    assert.equal(info.updateAvailable, false);
    assert.equal(info.next, null);
    assert.match(info.error ?? "", /Couldn't check what Deplo v99\.1\.0 needs/);
  } finally {
    capture.restore();
  }
});

test("a release that declares nothing is installed directly, as the releases before stops are", async () => {
  const capture = await github({ latest: "99.1.0" });
  try {
    const info = await asAdmin(getUpdateInfo);
    assert.equal(info.next, "v99.1.0");
    assert.equal(info.nextIsStop, false);
    assert.equal(info.stop, null);
  } finally {
    capture.restore();
  }
});

test("on the stop, the newer release waits for its conditions, then is offered with nothing to click", async () => {
  let met = false;
  __setThisReleaseForTest({
    updateStop: true,
    condition: async () => ({ met }),
  });
  const capture = await github({
    latest: "99.1.0",
    declares: { "99.1.0": { requiresStop: DEPLO_VERSION } },
  });
  try {
    const waiting = await asAdmin(getUpdateInfo);
    assert.equal(waiting.updateAvailable, false);
    assert.equal(waiting.next, null);
    assert.equal(waiting.stop?.waiting, true);
    assert.equal(waiting.stop?.version, `v${DEPLO_VERSION}`);
    assert.equal(
      waiting.stop?.reason,
      `Deplo v99.1.0 becomes available once v${DEPLO_VERSION} has finished getting ready.`,
    );

    met = true;
    const ready = await asAdmin(getUpdateInfo);
    assert.equal(ready.next, "v99.1.0");
    assert.equal(ready.stop, null);

    met = false;
    const later = await asAdmin(getUpdateInfo);
    assert.equal(later.next, "v99.1.0", "passing a stop is never undone");
  } finally {
    capture.restore();
  }
});

test("passing the stop is recorded even before any release requires it", async () => {
  __setThisReleaseForTest({ updateStop: true });
  const quiet = await github({ latest: DEPLO_VERSION });
  try {
    await getUpdateInfo();
  } finally {
    quiet.restore();
  }
  __setThisReleaseForTest({
    updateStop: true,
    condition: async () => ({ met: false }),
  });
  const capture = await github({
    latest: "99.1.0",
    declares: { "99.1.0": { requiresStop: DEPLO_VERSION } },
  });
  try {
    assert.equal((await getUpdateInfo()).next, "v99.1.0");
  } finally {
    capture.restore();
  }
});

test("an instance past a stop it never passed is told so, and offered nothing", async () => {
  const capture = await github({
    latest: "99.1.0",
    declares: { "99.1.0": { requiresStop: "0.0.1" } },
  });
  try {
    const info = await asAdmin(getUpdateInfo);
    assert.equal(info.next, null);
    assert.equal(info.stop?.waiting, false);
    assert.equal(info.stop?.version, "v0.0.1");
    assert.match(info.stop?.reason ?? "", /has to come after v0\.0\.1/);
  } finally {
    capture.restore();
  }
});

test("a member cannot read the update decision, and GitHub is not asked", async () => {
  const capture = await github({ latest: "99.1.0" });
  try {
    await assert.rejects(() => asMember(readUpdateInfo));
    assert.equal(capture.calls.length, 0);
    assert.equal((await asAdmin(readUpdateInfo)).next, "v99.1.0");
  } finally {
    capture.restore();
  }
});

test("the update notification names the stop Update installs, and says nothing while it waits", async () => {
  const capture = await github({
    latest: "99.1.0",
    published: ["99.0.0"],
    declares: { "99.1.0": { requiresStop: "99.0.0" }, "99.0.0": STOP },
  });
  try {
    const alert = deploUpdateAlert(await getUpdateInfo());
    assert.equal(alert?.title, "Deplo v99.0.0 is available");
    assert.equal(alert?.dedupe.state, "v99.0.0");
    assert.equal(
      alert?.body,
      "Deplo v99.1.0 has to come after v99.0.0, so Update installs v99.0.0 first.",
    );
  } finally {
    capture.restore();
  }
  __setThisReleaseForTest({
    updateStop: true,
    condition: async () => ({ met: false }),
  });
  const waiting = await github({
    latest: "99.1.0",
    declares: { "99.1.0": { requiresStop: DEPLO_VERSION } },
  });
  try {
    assert.equal(deploUpdateAlert(await getUpdateInfo()), null);
  } finally {
    waiting.restore();
  }
});

test("below the newest release's security floor, Deplo names the fix and the alert repeats it", async () => {
  const capture = await github({
    latest: "99.1.0",
    declares: { "99.1.0": { securityFloor: "v99.1.0" } },
  });
  try {
    const info = await getUpdateInfo();
    assert.equal(info.securityFix, "v99.1.0");
    const alert = deploUpdateAlert(info);
    assert.equal(alert?.key, "deplo_security_fix");
    assert.equal(alert?.title, "Deplo v99.1.0 fixes a security flaw");
    assert.equal(alert?.dedupe.state, "v99.1.0");
  } finally {
    capture.restore();
  }
});

test("a security floor this instance is already past asks for nothing more than an update", async () => {
  const capture = await github({
    latest: "99.1.0",
    declares: { "99.1.0": { securityFloor: DEPLO_VERSION } },
  });
  try {
    const info = await getUpdateInfo();
    assert.equal(info.securityFix, null);
    assert.equal(deploUpdateAlert(info)?.key, "deplo_update_available");
  } finally {
    capture.restore();
  }
});

test("the security alert still goes out while a stop keeps Update waiting", async () => {
  __setThisReleaseForTest({
    updateStop: true,
    condition: async () => ({ met: false }),
  });
  const capture = await github({
    latest: "99.1.0",
    declares: {
      "99.1.0": { requiresStop: DEPLO_VERSION, securityFloor: "99.1.0" },
    },
  });
  try {
    const info = await getUpdateInfo();
    assert.equal(info.next, null);
    assert.equal(deploUpdateAlert(info)?.key, "deplo_security_fix");
  } finally {
    capture.restore();
  }
});

test("What changed marks only the releases Update brings in, up to the stop", async () => {
  const capture = await github({
    latest: "99.1.0",
    published: ["99.0.1", "99.0.0", DEPLO_VERSION],
    declares: { "99.1.0": { requiresStop: "99.0.0" }, "99.0.0": STOP },
  });
  try {
    const { releases } = await asAdmin(listDeploReleases);
    assert.deepEqual(
      releases.map((r) => [r.tag, r.available]),
      [
        ["v99.1.0", false],
        ["v99.0.1", false],
        ["v99.0.0", true],
        [`v${DEPLO_VERSION}`, false],
      ],
    );
  } finally {
    capture.restore();
  }
});

// Past the first stop nothing waits on a server, so nothing is offered to do about one (ADR-0041).
// Kept one release, deprecated, for older API clients (lib/data/server-address.test.ts drives them).
test("an update stop names no server, and nothing offers to leave one behind", () => {
  const stop = (schema.getType("UpdateStop") as GraphQLObjectType).getFields();
  const live = Object.values(stop).filter((f) => !f.deprecationReason);
  assert.deepEqual(live.map((f) => f.name).sort(), [
    "reason",
    "version",
    "waiting",
  ]);
  assert.ok(
    schema.getMutationType()!.getFields().leaveServerBehind?.deprecationReason,
  );
});
