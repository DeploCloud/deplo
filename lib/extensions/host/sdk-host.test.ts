import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { seedApp, seedServer } from "../../data/app-graph-test-helpers";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../../data/identity-test-helpers";
import {
  grantInstance,
  HOSTING_EXT,
  seedHostingExtension,
  seedProfile,
} from "../../data/instance-actions/instance-test-helpers";
import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  extensionBadges,
  extensionInstallations,
} from "../../db/schema/control-plane/extensions";
import { teams, users } from "../../db/schema/control-plane/identity";
import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { CALLS_PER_RUN } from "./protocol";
import { type CallContext, hostCall } from "./sdk-host";
import { openRun } from "../judge/run";

const STAFF = "user_staff";
const APP = "prj_customer";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  await seedProfile("hosting");
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: STAFF, teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
    ],
  });
  await db.update(users).set({ twoFactorEnabled: true });
  await grantInstance(db, STAFF);
  await seedServer(db);
  await seedApp(db, { id: APP, teamId: TEAM_A });
  await seedHostingExtension(db, ["ui.slot: app.sidebar", "apps.list"]);
});

const click = async (fn: "staff" | "member"): Promise<CallContext> => ({
  run: await openRun({
    installationId: HOSTING_EXT,
    trigger: "ui",
    teamId: TEAM_B,
    mainAction: fn,
    userId: STAFF,
  }),
  manifest: {} as never,
  calls: 0,
  toasts: [],
});

test("a staff click sets a badge on a customer's app; a member's click only where they are", async () => {
  const badge = JSON.stringify({
    slot: "app.sidebar",
    appId: APP,
    badge: { label: "Overdue", tone: "warning" },
  });
  const member = await hostCall(await click("member"), "ui.slot", badge);
  assert.equal(member.ok, false);
  const staff = await hostCall(await click("staff"), "ui.slot", badge);
  assert.deepEqual(staff, { ok: true, value: null });
  const rows = await db.select().from(extensionBadges);
  assert.deepEqual(
    rows.map((r) => [r.appId, r.label]),
    [[APP, "Overdue"]],
  );
});

test("calls sent together past the limit lose only the ones over it", async () => {
  const ctx = await click("staff");
  const gone = JSON.stringify({ slot: "app.sidebar", appId: "prj_gone" });
  const replies = await Promise.all(
    Array.from({ length: CALLS_PER_RUN + 5 }, () =>
      hostCall(ctx, "ui.slot", gone),
    ),
  );
  const limited = replies.map((r) => !r.ok && r.code === "RATE_LIMITED");
  assert.deepEqual(limited, [
    ...Array(CALLS_PER_RUN).fill(false),
    ...Array(5).fill(true),
  ]);
});

test("with no team, a click lists the person's own teams; staff on the profile's extension, every team", async () => {
  await seedApp(db, { id: "prj_own", slug: "own", teamId: TEAM_B });
  const list = async (installationId: string) => {
    const r = await hostCall(
      {
        run: await openRun({
          installationId,
          trigger: "ui",
          teamId: null,
          mainAction: "staff",
          userId: STAFF,
        }),
        manifest: {} as never,
        calls: 0,
        toasts: [],
      },
      "apps.list",
      "{}",
    );
    assert.ok(r.ok, JSON.stringify(r));
    return (r.value as { id: string }[]).map((a) => a.id).sort();
  };
  await db.insert(extensionInstallations).values({
    id: "ext_uptime",
    slug: "uptime",
    version: "1.0.0",
    manifest: {
      slug: "uptime",
      permissions: ["apps.list"],
      user_permissions: [
        { name: "ext.uptime.staff", label: "Staff", reach: "instance" },
      ],
      actions: { staff: "ext.uptime.staff" },
    },
    installedAt: "2026-01-01T00:00:00.000Z",
  });
  await grantInstance(db, STAFF, "ext.uptime.staff");
  assert.deepEqual(await list("ext_uptime"), ["prj_own"]);
  assert.deepEqual(await list(HOSTING_EXT), [APP, "prj_own"].sort());

  // A team that asks a second factor of its members is not one they can act in yet.
  await db.update(teams).set({ requireTwoFactor: true });
  await db.update(users).set({ twoFactorEnabled: false });
  await seedProfile("standard");
  assert.deepEqual(await list("ext_uptime"), []);
});
