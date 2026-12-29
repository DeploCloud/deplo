import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import {
  appGrants as appGrantsTable,
  membershipCapabilities as membershipCapabilitiesTable,
  memberships as membershipsTable,
} from "../../db/schema/control-plane/access-control";
import { users as usersTable } from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import { openOrSyncPreview } from "../../deploy/preview-lifecycle/open-sync";
import { seedPreview } from "../app-graph-test-helpers";
import { TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import { destroyPreview, listAppPreviews, redeployPreview } from "./index";
import { listPreviewEnvVars } from "./env-vars";
import {
  PR,
  USER_B,
  seedPreviewApp,
  setupPreviews,
} from "./previews-test-helpers";

const h = setupPreviews();

test("another team can neither destroy nor redeploy a preview", async () => {
  await seedPreviewApp(h.db, "prj_1", { slug: "blog", teamId: TEAM_A });
  const res = await openOrSyncPreview("prj_1", PR, { actor: "o" });

  await runWithIdentity({ userId: USER_B, teamId: TEAM_B }, async () => {
    await assert.rejects(() => destroyPreview(res.previewId!), /not found/i);
    await assert.rejects(() => redeployPreview(res.previewId!), /not found/i);
  });

  const row = (
    await h.db
      .select()
      .from(appPreviewsTable)
      .where(eq(appPreviewsTable.id, res.previewId!))
  )[0]!;
  assert.equal(row.state, "open");
});

test("a closed pull request is refused, not silently skipped", async () => {
  await seedPreviewApp(h.db, "prj_1", { slug: "blog" });
  await seedPreview(h.db, {
    id: "prv_closed",
    appId: "prj_1",
    prNumber: 1,
    state: "closed",
  });
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, async () => {
    await assert.rejects(() => redeployPreview("prv_closed"), /closed/i);
  });
});

test("the list puts open pull requests first, most recently touched on top", async () => {
  await seedPreviewApp(h.db, "prj_1", { slug: "blog" });
  await seedPreview(h.db, {
    id: "prv_closed",
    appId: "prj_1",
    prNumber: 1,
    state: "closed",
    lastActivityAt: "2026-09-05T12:00:00.000Z",
  });
  await seedPreview(h.db, {
    id: "prv_stale",
    appId: "prj_1",
    prNumber: 2,
    lastActivityAt: "2026-09-01T12:00:00.000Z",
  });
  await seedPreview(h.db, {
    id: "prv_fresh",
    appId: "prj_1",
    prNumber: 3,
    lastActivityAt: "2026-09-03T12:00:00.000Z",
  });
  const view = await runWithIdentity({ userId: USER_1, teamId: TEAM_A }, () =>
    listAppPreviews("prj_1"),
  );
  assert.deepEqual(
    view.previews.map((p) => p.id),
    ["prv_fresh", "prv_stale", "prv_closed"],
  );
});

test("a grant on the App is enough to manage its previews", async () => {
  await seedPreviewApp(h.db, "prj_1", { slug: "blog" });
  await h.db.insert(usersTable).values({
    id: "user_dev",
    email: "dev@example.io",
    username: "dev",
    name: "dev",
    role: "member",
    avatarColor: "#abc",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  await h.db.insert(membershipsTable).values({
    id: "mem_dev",
    userId: "user_dev",
    teamId: TEAM_A,
    role: "member",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await h.db
    .insert(membershipCapabilitiesTable)
    .values({ membershipId: "mem_dev", capability: "view" });
  await h.db.insert(appGrantsTable).values(
    (["manage_previews", "manage_env"] as const).map((capability) => ({
      appId: "prj_1",
      userId: "user_dev",
      capability,
    })),
  );
  await seedPreview(h.db, { id: "prv_1", appId: "prj_1", prNumber: 1 });

  await runWithIdentity({ userId: "user_dev", teamId: TEAM_A }, async () => {
    assert.deepEqual(await listPreviewEnvVars("prj_1"), []);
    assert.equal(await destroyPreview("prv_1"), true);
  });
});
