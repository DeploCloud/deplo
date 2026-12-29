import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Manifest } from "@deplocloud/sdk/manifest";
import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import {
  currentIdentity,
  instanceActor,
  runWithIdentity,
} from "../auth/request-context";
import { actorName } from "../auth/current-user";
import { recordActivity } from "../data/activity";
import { extensionViewer, mayClickSome } from "../data/extension-pages";
import { seedApp, seedServer, SERVER_1 } from "../data/app-graph-test-helpers";
import { listApps } from "../data/apps/listing";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../data/identity-test-helpers";
import { requireInstanceBadge } from "../data/instance-actions/gate";
import {
  grantInstance,
  HOSTING_EXT,
  HOSTING_STAFF,
  seedHostingExtension,
  seedProfile,
  withInstanceBadge,
} from "../data/instance-actions/instance-test-helpers";
import { requireAppCapability } from "../data/node-access";
import { __setTestDb, __resetTestDb } from "../db/client";
import { passkey, session } from "../db/schema/auth";
import { activities } from "../db/schema/control-plane/activity";
import {
  extensionDecisions,
  extensionInstallations,
  extensionRuns,
  extensionUserGrants,
} from "../db/schema/control-plane/extensions";
import { users } from "../db/schema/control-plane/identity";
import { serverIpAddresses } from "../db/schema/control-plane/network";
import { instanceSettings } from "../db/schema/control-plane/instance";
import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { UserError } from "../i18n/user-error";
import { __setAgentConnectorForTest } from "../infra/agent-client/connect";
import { AgentOfflineError } from "../infra/agent-client/errors";
import {
  aloneHeld,
  getActiveTeamId,
  isInstanceAdmin,
  requireActiveTeamId,
  requireCapability,
  requireInstanceAdmin,
} from "../membership";
import { setStoredPublicBaseUrl } from "../public-url";
import { ALL_CAPABILITIES } from "../types/identity";
import { INSTANCE_ACTIONS, isInstanceAction } from "./catalog";
import { install, probeDepx } from "./host/host-test-helpers";
import { startHost, stopHost } from "./host/process";
import {
  CALLS_PER_MINUTE,
  type CallContext,
  hostCall,
  PROFILE_CALLS_PER_MINUTE,
} from "./host/sdk-host";
import { execute, executeOwn, judge, judgeClick } from "./judge";
import { runWorker } from "./worker-run";
import { profileInstallation } from "./judge/installation";
import { ExtensionForbidden, ExtensionRefused } from "./judge/refusal";
import { openRun } from "./judge/run";

const STAFF = "user_staff";
const PLAIN = "user_plain";
const HOME = "team_home";
const APP_B = "prj_beta";
const NOT_SIGNED = "the installation is not the profile's, signed";
const NOT_PROFILE = "the extension is not for this Deplo's profile";
const NO_GRANT = "the person lacks the function's permission";
const NO_2FA = "the person has no second factor";

const PERMISSIONS = [
  "teams.suspend",
  "teams.provision",
  "ip.history",
  "apps.provision_template",
  "apps.suspend",
  "apps.deploy",
  "apps.read",
  "ip.assign",
  "servers.manage",
];

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-instance-"));
  setStoredPublicBaseUrl("https://deplo.example.com");
});

after(async () => {
  stopHost();
  setStoredPublicBaseUrl(null);
  __resetTestDb();
  await pg.close();
});

// STAFF works for the provider and sits in a team of their own: never in a customer's.
async function seed(
  profile: "standard" | "hosting" = "hosting",
  over: Parameters<typeof seedHostingExtension>[2] = {},
): Promise<void> {
  await truncateAll(pg);
  await seedProfile(profile);
  await seedIdentity(db, {
    teams: [
      { id: TEAM_A, slug: "alpha" },
      { id: TEAM_B, slug: "beta" },
      { id: HOME, slug: "home" },
    ],
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: STAFF, teamId: HOME, role: "viewer" },
      { id: PLAIN, teamId: TEAM_A, role: "viewer" },
    ],
  });
  await db.update(users).set({ name: "Anna" }).where(eq(users.id, STAFF));
  await twoFactor(STAFF, true);
  await grantInstance(db, STAFF);
  await seedHostingExtension(db, PERMISSIONS, over);
}
beforeEach(() => seed());

const twoFactor = (id: string, on: boolean) =>
  db.update(users).set({ twoFactorEnabled: on }).where(eq(users.id, id));
const alone = (installationId = HOSTING_EXT) =>
  openRun({
    installationId,
    trigger: "webhook",
    teamId: null,
    mainAction: "billing",
  });
const click = (
  userId = STAFF,
  { fn = "staff", teamId = TEAM_A, installationId = HOSTING_EXT } = {},
) => openRun({ installationId, trigger: "ui", teamId, mainAction: fn, userId });
const suspend = { action: "teams.suspend", teamId: TEAM_B, target: TEAM_B };
const forbidden = (e: unknown) => e instanceof ExtensionForbidden;
const withKey = (key: string) => (e: unknown) =>
  e instanceof UserError && e.key === key;
const reasons = async () =>
  (
    await db
      .select({ reason: extensionDecisions.reason })
      .from(extensionDecisions)
      .orderBy(extensionDecisions.seq)
  ).map((r) => r.reason);
const lastReason = async () => (await reasons()).at(-1);
const hosting = async () => {
  const [row] = await db
    .select()
    .from(extensionInstallations)
    .where(eq(extensionInstallations.id, HOSTING_EXT));
  return row;
};
const remanifest = async (over: Record<string, unknown>) => {
  const { manifest } = await hosting();
  await db
    .update(extensionInstallations)
    .set({ manifest: { ...(manifest as object), ...over } })
    .where(eq(extensionInstallations.id, HOSTING_EXT));
};

test("every lock open, an instance action runs with nobody on the request", async () => {
  assert.equal(await profileInstallation(await hosting()), true);
  const d = await judge(await alone(), suspend);
  const id = execute(d, () => currentIdentity());
  assert.equal(id?.userId, undefined);
  assert.equal(id?.extension?.capability, null);
  assert.equal(id?.extension?.instancePermission, "manage_services");
  assert.equal(instanceActor(d), "hosting");
  const none = await judge(await alone(), {
    action: "teams.provision",
    teamId: null,
  });
  assert.equal(await execute(none, () => getActiveTeamId()), null);
  assert.deepEqual(await reasons(), [null, null]);
});

test("the install's lock alone refuses: an upload, signed or not", async () => {
  for (const signedBy of ["production", null]) {
    await seed("hosting", { origin: "upload", signedBy });
    assert.equal(await profileInstallation(await hosting()), false);
    await assert.rejects(judge(await alone(), suspend), forbidden);
    assert.equal(await lastReason(), NOT_SIGNED);
  }
});

test("the signature's lock alone refuses: a signer this build does not trust", async () => {
  await seed("hosting", { signedBy: "development" });
  assert.equal(await profileInstallation(await hosting()), false);
  await assert.rejects(judge(await alone(), suspend), forbidden);
  assert.equal(await lastReason(), NOT_SIGNED);
});

test("the profile's lock alone refuses: a standard Deplo, a manifest with no profile or another", async () => {
  await seed("standard");
  assert.equal(await profileInstallation(await hosting()), false);
  await assert.rejects(judge(await alone(), suspend), forbidden);
  assert.equal(await lastReason(), NOT_PROFILE);
  // A row changed by hand to name what a standard Deplo is.
  await remanifest({ profile: "standard" });
  await assert.rejects(judge(await alone(), suspend), forbidden);

  await seed();
  for (const profile of [undefined, "standard"]) {
    await remanifest({ profile });
    await assert.rejects(judge(await alone(), suspend), forbidden);
    assert.equal(await lastReason(), NOT_PROFILE);
  }
});

test("the locks are read again on every call of a run", async () => {
  const run = await alone();
  await judge(run, suspend);
  await db
    .update(extensionInstallations)
    .set({ origin: "upload" })
    .where(eq(extensionInstallations.id, HOSTING_EXT));
  await assert.rejects(judge(run, suspend), forbidden);
});

test("a manifest without the action is refused even with every lock open", async () => {
  await assert.rejects(
    judge(await alone(), { action: "teams.close", teamId: TEAM_B }),
    forbidden,
  );
  assert.equal(await lastReason(), "not declared in the manifest");
});

test("a click runs for a grant holder who is in no team of the customer's, and only names them", async () => {
  const run = await click();
  await judgeClick(run);
  for (const [request, permission] of [
    [suspend, "manage_services"],
    [{ action: "apps.deploy", teamId: TEAM_B }, undefined],
  ] as const) {
    const d = await judge(run, request);
    assert.equal(d.userId, STAFF);
    assert.equal(instanceActor(d), "Anna via hosting");
    const id = execute(d, () => currentIdentity());
    assert.equal(id?.userId, undefined, "the extension acts alone");
    assert.equal(id?.extension?.instancePermission, permission);
  }
  // An instance admin holds every function of reach instance, as today.
  await twoFactor(USER_1, true);
  await judge(await click(USER_1, { teamId: TEAM_B }), suspend);
});

test("a click without the function's grant is refused", async () => {
  await grantInstance(db, PLAIN, "ext.other.staff");
  await twoFactor(PLAIN, true);
  const run = await click(PLAIN);
  await assert.rejects(judgeClick(run), forbidden);
  await assert.rejects(judge(run, suspend), forbidden);
  assert.deepEqual(await reasons(), [NO_GRANT, NO_GRANT]);
});

test("a member's click on another function never reaches an instance action", async () => {
  const run = await click(PLAIN, { fn: "member" });
  await judgeClick(run);
  await assert.rejects(
    judge(run, { action: "teams.suspend", teamId: TEAM_A }),
    forbidden,
  );
  assert.equal(
    await lastReason(),
    "only a function of reach instance runs an instance action",
  );
});

async function seedPasskey(userId: string) {
  await db.insert(passkey).values({
    id: "pk",
    name: "device",
    userId,
    publicKey: "cHVibGljLWtleQ",
    credentialID: "cred",
    counter: 0,
    deviceType: "singleDevice",
    backedUp: false,
    createdAt: new Date(),
    rpId: "deplo.example.com",
  });
  for (const authMethod of ["passkey", "password"])
    await db.insert(session).values({
      id: `ses_${authMethod}`,
      token: authMethod,
      userId,
      authMethod,
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
}
const signedIn = <T>(method: "passkey" | "password", fn: () => T) =>
  runWithIdentity(
    { userId: STAFF, teamId: HOME, sessionId: `ses_${method}` },
    fn,
  );

test("hosting: a grant holder without 2FA is refused, a verified passkey passes", async () => {
  await twoFactor(STAFF, false);
  await assert.rejects(judgeClick(await click()), forbidden);
  assert.equal(await lastReason(), NO_2FA);
  await seedPasskey(STAFF);
  await signedIn("passkey", async () => judgeClick(await click()));
  await assert.rejects(
    signedIn("password", async () => judgeClick(await click())),
    forbidden,
  );
  assert.equal(await lastReason(), NO_2FA);
});

test("pages and slots hide what a click without a second factor would refuse", async () => {
  const manifest = {
    ...((await hosting()).manifest as Manifest),
    actions: { staff: HOSTING_STAFF },
  };
  for (const on of [true, false]) {
    await twoFactor(STAFF, on);
    const viewer = await runWithIdentity({ userId: STAFF, teamId: HOME }, () =>
      extensionViewer(),
    );
    assert.equal(mayClickSome(manifest, viewer!.person), on);
  }
});

test("a worker's calls are judged on the click's own sign-in, not on whoever started the host", async () => {
  await twoFactor(STAFF, false);
  await twoFactor(USER_1, true);
  await seedPasskey(STAFF);
  await db
    .update(instanceSettings)
    .set({ extensionsEnabled: true, canaryReleases: true, devMode: true });
  const permission = "ext.probe.staff";
  await grantInstance(db, STAFF, permission);
  const probe = await install(
    probeDepx({
      permissions: ["cron", "team.read"],
      user_permissions: [
        {
          name: permission,
          label: "Staff",
          reach: "instance",
          defaults: { owner: false, member: false, viewer: false },
        },
      ],
      actions: { call: permission },
    }),
  );
  signedIn("password", () => startHost());
  const outcome = await signedIn("passkey", () =>
    runWorker(
      probe,
      { group: "functions", name: "call" },
      {
        trigger: "ui",
        teamId: HOME,
        userId: STAFF,
        input: { action: "team.read", input: {} },
      },
    ),
  );
  assert.equal(outcome.ok, true, JSON.stringify(outcome));
  assert.deepEqual(await reasons(), [null, null]);
});

test("losing the grant, the second factor or the account stops the run at the next call", async () => {
  const run = await click();
  await judge(run, suspend);
  const stops = async (why: string) => {
    await assert.rejects(judge(run, suspend), forbidden);
    assert.equal(await lastReason(), why);
  };
  await db.delete(extensionUserGrants);
  await stops(NO_GRANT);
  await grantInstance(db, STAFF);
  await judge(run, suspend);

  await twoFactor(STAFF, false);
  await stops(NO_2FA);
  await twoFactor(STAFF, true);
  await judge(run, suspend);

  for (const off of [{ suspended: true }, { mustChangePassword: true }]) {
    await db.update(users).set(off).where(eq(users.id, STAFF));
    await stops("the person's account is not active");
    await db
      .update(users)
      .set({ suspended: false, mustChangePassword: false })
      .where(eq(users.id, STAFF));
  }
  await judge(run, suspend);

  // Today's actions of the same run stop too: nobody is left on the request to refuse them later.
  await db.delete(extensionUserGrants);
  await assert.rejects(
    judge(run, { action: "apps.deploy", teamId: TEAM_B }),
    forbidden,
  );
});

test("an instance badge passes only its own gate", async () => {
  const refused = withKey("access.instanceAdminOnly");
  await seedServer(db);
  await seedApp(db, { id: APP_B, teamId: TEAM_B });
  // Even a click of an instance admin gives the badge none of their power.
  const admin = { id: USER_1, name: USER_1 };
  for (const clicker of [undefined, admin])
    await withInstanceBadge(
      "teams.suspend",
      async () => {
        assert.deepEqual(requireInstanceBadge("manage_services"), {
          slug: "hosting",
        });
        for (const { permission } of Object.values(INSTANCE_ACTIONS))
          if (permission !== "manage_services")
            assert.throws(() => requireInstanceBadge(permission), refused);
        await assert.rejects(requireInstanceAdmin());
        assert.equal(await isInstanceAdmin(), false);
        for (const cap of ALL_CAPABILITIES)
          await assert.rejects(requireCapability(cap), cap);
        await assert.rejects(requireActiveTeamId());
        await assert.rejects(listApps());
        await assert.rejects(requireAppCapability(APP_B, "view"));
        assert.deepEqual(await aloneHeld(TEAM_B), []);
      },
      { teamId: TEAM_B, clicker },
    );
});

test("nobody but an extension alone passes an instance gate", async () => {
  const refused = withKey("access.instanceAdminOnly");
  const gate = () => requireInstanceBadge("manage_services");
  const extension = {
    slug: "hosting",
    installationId: HOSTING_EXT,
    capability: null,
    scope: null,
  };
  const token = {
    id: "tok",
    capabilities: ALL_CAPABILITIES,
    scope: null,
    instanceAdmin: true,
  };
  const person = { userId: USER_1, teamId: TEAM_A };
  assert.throws(gate, refused);
  for (const identity of [
    person,
    { ...person, token },
    { teamId: TEAM_A, extension },
    {
      ...person,
      extension: {
        ...extension,
        instancePermission: "manage_services" as const,
      },
    },
  ])
    assert.throws(() => runWithIdentity(identity, gate), refused);
});

test("apps.provision_template's badge holds create_apps in the target team only", async () => {
  await seedServer(db);
  await seedApp(db, { id: APP_B, teamId: TEAM_B });
  const d = await judge(await alone(), {
    action: "apps.provision_template",
    teamId: TEAM_A,
  });
  await execute(d, async () => {
    assert.equal((await requireCapability("create_apps")).teamId, TEAM_A);
    requireInstanceBadge("manage_services");
    for (const cap of ALL_CAPABILITIES)
      if (cap !== "create_apps") await assert.rejects(requireCapability(cap));
    assert.deepEqual(await aloneHeld(TEAM_B), []);
    await assert.rejects(
      requireAppCapability(APP_B, "create_apps"),
      withKey("apps.notFound"),
    );
  });
  await assert.rejects(
    judge(await alone(), { action: "apps.provision_template", teamId: null }),
    (e) => e instanceof ExtensionRefused && e.code === "BAD_INPUT",
  );
});

test("an instance decision is spent once, and never as an extension-only one", async () => {
  const d = await judge(await alone(), suspend);
  execute(d, () => null);
  assert.throws(() => execute(d, () => null), forbidden);
  const other = await judge(await alone(), suspend);
  assert.throws(() => executeOwn(other, () => null), /for a Deplo action/);
});

test("the log keeps action, permission, person and target", async () => {
  const run = await click();
  await judge(run, suspend);
  const [row] = await db
    .select()
    .from(extensionDecisions)
    .innerJoin(extensionRuns, eq(extensionRuns.id, extensionDecisions.runId));
  const { extension_decisions: d, extension_runs: r } = row;
  assert.deepEqual(
    [d.action, d.capability, d.userPermission, d.target, d.teamId, d.decision],
    [
      "teams.suspend",
      "manage_services",
      HOSTING_STAFF,
      TEAM_B,
      TEAM_B,
      "allow",
    ],
  );
  assert.equal(d.superficial, false);
  assert.equal(r.triggeredByUser, STAFF);
});

test("reading the settings is superficial in the log, writing them is not", async () => {
  await remanifest({ permissions: [...PERMISSIONS, "hosting.settings.write"] });
  const ctx: CallContext = {
    run: await alone(),
    manifest: (await hosting()).manifest as Manifest,
    calls: 0,
    toasts: [],
  };
  for (const input of [{ op: "read" }, { op: "write", graceDays: 14 }]) {
    const r = await hostCall(
      ctx,
      "hosting.settings.write",
      JSON.stringify(input),
    );
    assert.ok(r.ok, JSON.stringify(r));
  }
  const rows = await db
    .select({ superficial: extensionDecisions.superficial })
    .from(extensionDecisions)
    .orderBy(extensionDecisions.seq);
  assert.deepEqual(
    rows.map((r) => r.superficial),
    [true, false],
  );
});

test("a staff click's Activity names the person and the extension, an extension alone only itself", async () => {
  const record = async (clicked: boolean, action: string) => {
    const run = clicked ? await click() : await alone();
    const d = await judge(run, { action, teamId: TEAM_B });
    await execute(d, async () =>
      recordActivity(
        "instance",
        action,
        // Today's actions ask who acts, an instance one is told.
        action === "apps.deploy" ? await actorName() : instanceActor(d),
        null,
        TEAM_B,
      ),
    );
  };
  for (const clicked of [true, false])
    for (const action of ["teams.suspend", "apps.deploy"])
      await record(clicked, action);
  const rows = await db.select().from(activities).orderBy(activities.seq);
  assert.deepEqual(
    rows.map((r) => [r.actor, r.actorUserId, r.actorExtension]),
    [
      ["Anna", STAFF, "hosting"],
      ["Anna", STAFF, "hosting"],
      ["hosting", null, "hosting"],
      ["hosting", null, "hosting"],
    ],
  );
});

// Not the profile's: an admin uploaded it, and STAFF holds its one instance permission.
async function seedUptime(permissions = ["apps.deploy"]): Promise<void> {
  await db.insert(extensionInstallations).values({
    id: "ext_uptime",
    slug: "uptime",
    version: "1.0.0",
    manifest: {
      slug: "uptime",
      permissions,
      user_permissions: [
        { name: "ext.uptime.staff", label: "Staff", reach: "instance" },
      ],
      actions: { staff: "ext.uptime.staff", member: "view" },
    },
    installedAt: "2026-01-01T00:00:00.000Z",
  });
  await grantInstance(db, STAFF, "ext.uptime.staff");
}
const areaClick = (userId = STAFF, fn = "staff") =>
  openRun({
    installationId: "ext_uptime",
    trigger: "ui",
    teamId: null,
    mainAction: fn,
    userId,
  });

test("another extension's instance function still needs membership for a team action", async () => {
  await seedUptime();
  const run = await click(STAFF, {
    installationId: "ext_uptime",
    teamId: HOME,
  });
  const d = await judge(run, { action: "apps.deploy", teamId: HOME });
  assert.equal(
    execute(d, () => currentIdentity()?.userId),
    STAFF,
    "the person stays on the request",
  );
  await assert.rejects(
    judge(run, { action: "apps.deploy", teamId: TEAM_B }),
    forbidden,
  );
  assert.equal(await lastReason(), "the person is not a member of the team");
});

test("another extension's click with no team asks for the grant, the second factor and the account", async () => {
  await seedUptime(["storage.read"]);
  const note = { action: "storage.select", teamId: null };
  const run = await areaClick();
  await judgeClick(run);
  const d = await judge(run, note);
  assert.deepEqual([d.userId, d.clicker, d.teamId], [STAFF, null, null]);

  const refused = async (reason: string, userId = STAFF) => {
    await assert.rejects(judgeClick(await areaClick(userId)), forbidden);
    assert.equal(await lastReason(), reason);
  };
  await refused(NO_GRANT, PLAIN);
  // The run already open stops too: every call asks again.
  const account = async (set: Partial<typeof users.$inferInsert>) =>
    db.update(users).set(set).where(eq(users.id, STAFF));
  const stops: [Partial<typeof users.$inferInsert>, string][] = [
    [{ twoFactorEnabled: false }, NO_2FA],
    [{ suspended: true }, "the person's account is not active"],
    [{ mustChangePassword: true }, "the person's account is not active"],
  ];
  for (const [set, reason] of stops) {
    await account(set);
    await refused(reason);
    await assert.rejects(judge(run, note), forbidden);
    assert.equal(await lastReason(), reason);
    await account({
      twoFactorEnabled: true,
      suspended: false,
      mustChangePassword: false,
    });
  }
  await db
    .delete(extensionUserGrants)
    .where(eq(extensionUserGrants.permission, "ext.uptime.staff"));
  await assert.rejects(judge(run, note), forbidden);
  assert.equal(await lastReason(), NO_GRANT);
});

test("in a standard Deplo that click needs no second factor", async () => {
  await seed("standard");
  await seedUptime();
  await twoFactor(STAFF, false);
  await judgeClick(await areaClick());
  assert.equal(await lastReason(), null);
});

test("a click with no team opens no team, no hosting action and no function of the team", async () => {
  await seedUptime(["apps.deploy", "teams.suspend"]);
  const run = await areaClick();
  await judgeClick(run);
  await assert.rejects(
    judge(run, { action: "apps.deploy", teamId: TEAM_B }),
    forbidden,
  );
  assert.equal(await lastReason(), "the person is not a member of the team");
  await assert.rejects(
    judge(run, { action: "apps.deploy", teamId: null }),
    (e) => e instanceof ExtensionRefused,
  );
  for (const teamId of [TEAM_B, null]) {
    await assert.rejects(judge(run, { ...suspend, teamId }), forbidden);
    assert.equal(await lastReason(), NOT_SIGNED);
  }
  await assert.rejects(judgeClick(await areaClick(STAFF, "member")), forbidden);
  assert.equal(await lastReason(), "the function needs a team");
});

test("servers.manage is still refused", async () => {
  await assert.rejects(
    judge(await alone(), { action: "servers.manage", teamId: TEAM_A }),
    forbidden,
  );
  assert.equal(isInstanceAction("servers.manage"), false);
});

test("a call lands where its input says, whatever team the click came from", async () => {
  await seedServer(db);
  await seedApp(db, { id: APP_B, teamId: TEAM_B });
  const ctx: CallContext = {
    run: await click(),
    manifest: (await hosting()).manifest as Manifest,
    calls: 0,
    toasts: [],
  };
  const calls = [
    ["teams.suspend", { teamId: TEAM_B }, false],
    ["apps.suspend", { appId: APP_B }, false],
    ["ip.history", { address: "203.0.113.7" }, false],
    ["teams.suspend", { teamId: TEAM_B, nope: 1 }, "BAD_INPUT"],
    ["teams.close", { teamId: TEAM_B }, "FORBIDDEN"],
  ] as const;
  for (const [action, input, code] of calls) {
    const r = await hostCall(ctx, action, JSON.stringify(input));
    assert.equal(!r.ok && r.code, code, action);
  }
  const rows = await db
    .select()
    .from(extensionDecisions)
    .orderBy(extensionDecisions.seq);
  assert.deepEqual(
    rows.map((r) => [r.teamId, r.target, r.decision]),
    [
      [TEAM_B, null, "allow"],
      [TEAM_B, APP_B, "allow"],
      [null, "203.0.113.7", "allow"],
      [TEAM_B, null, "deny"],
      [TEAM_B, null, "deny"],
    ],
  );
});

test("a server that is off is tried again later, and what is gone is not found", async () => {
  await seedServer(db);
  await db.insert(serverIpAddresses).values({
    serverId: SERVER_1,
    address: "203.0.113.7",
    kind: "dedicated",
    createdAt: new Date().toISOString(),
  });
  __setAgentConnectorForTest(async () => {
    throw new AgentOfflineError(SERVER_1);
  });
  const ctx: CallContext = {
    run: await alone(),
    manifest: (await hosting()).manifest as Manifest,
    calls: 0,
    toasts: [],
  };
  try {
    const give = { serverId: SERVER_1, address: "203.0.113.7", teamId: TEAM_B };
    for (const [action, input, code] of [
      ["ip.assign", give, "UNAVAILABLE"],
      ["apps.read", { appId: "prj_gone" }, "NOT_FOUND"],
      ["apps.suspend", { appId: "prj_gone" }, "NOT_FOUND"],
    ] as const) {
      const r = await hostCall(ctx, action, JSON.stringify(input));
      assert.equal(!r.ok && r.code, code, action);
    }
  } finally {
    __setAgentConnectorForTest();
  }
});

test("the profile's extension has 6000 calls a minute, any other 600 whatever its manifest says", async () => {
  assert.deepEqual([CALLS_PER_MINUTE, PROFILE_CALLS_PER_MINUTE], [600, 6000]);
  await remanifest({ permissions: ["storage.read"] });
  const refusedAfter = async (made: number) => {
    await pg.query(
      `insert into rate_limits ("key", "count", "reset_at") values ($1, $2, now() + interval '1 minute')
       on conflict ("key") do update set "count" = excluded."count"`,
      [`extension:${HOSTING_EXT}`, made],
    );
    const r = await hostCall(
      {
        run: await alone(),
        manifest: (await hosting()).manifest as Manifest,
        calls: 0,
        toasts: [],
      },
      "storage.read",
      "{}",
    );
    return !r.ok && r.code === "RATE_LIMITED";
  };
  const set = (over: Partial<typeof extensionInstallations.$inferInsert>) =>
    db
      .update(extensionInstallations)
      .set(over)
      .where(eq(extensionInstallations.id, HOSTING_EXT));

  assert.equal(await refusedAfter(5999), false);
  assert.equal(await refusedAfter(6000), true);
  assert.equal(await lastReason(), "over 6000 calls a minute");
  // The manifest still says `profile`: only where it came from and who signed it count.
  for (const over of [
    { origin: "upload", signedBy: "production" },
    { origin: "upload", signedBy: null },
    { origin: "profile", signedBy: "development" },
  ]) {
    await set(over);
    assert.equal(await refusedAfter(599), false, JSON.stringify(over));
    assert.equal(await refusedAfter(600), true, JSON.stringify(over));
    assert.equal(await lastReason(), "over 600 calls a minute");
  }
});
