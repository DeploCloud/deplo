import { test, before, beforeEach, after, describe } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../data/identity-test-helpers";
import {
  narrowedScope,
  requirePersonalSession,
  runWithIdentity,
  type ExtensionBadge,
  type TokenScope,
} from "./request-context";
import { actorName, getCurrentUser } from "./current-user";
import {
  canConfigureTraefik,
  canExposePorts,
  canMountHostVolumes,
  hasCapability,
  isInstanceAdmin,
  requireCapability,
  requireInstanceAdmin,
  requirePersonMembership,
} from "../membership";
import { withRequestCache } from "../request-cache";
import { listMyTeams } from "../data/teams";
import { UserError } from "../i18n/user-error";

const VIEWER = "user_viewer";

const badge = (over: Partial<ExtensionBadge> = {}): ExtensionBadge => ({
  slug: "uptime",
  installationId: "ext_uptime",
  capability: "control_apps",
  scope: null,
  ...over,
});

const PROJECT_SCOPE: TokenScope = {
  teamIds: [TEAM_A],
  wholeTeamIds: [],
  projectIds: ["prj_site"],
  folderIds: [],
  appIds: [],
  appProjectIds: [],
};

const withKey = (key: string) => (err: unknown) =>
  err instanceof UserError && err.key === key;

describe("an extension's badge (ADR-0053)", () => {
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
    await seedIdentity(db, {
      users: [
        { id: USER_1, teamId: TEAM_A, role: "owner" },
        { id: VIEWER, teamId: TEAM_A, role: "viewer" },
      ],
    });
    await pg.query(
      `insert into memberships (id, user_id, team_id, role, created_at)
       values ('mem_user_1_b', $1, $2, 'owner', '2026-01-01T00:00:00.000Z')`,
      [USER_1, TEAM_B],
    );
  });

  test("a request is a person or an extension, and a token never carries a badge", () => {
    assert.throws(() => runWithIdentity({ teamId: TEAM_A }, () => 0));
    assert.throws(() =>
      runWithIdentity(
        {
          userId: USER_1,
          teamId: TEAM_A,
          extension: badge(),
          token: {
            id: "tok",
            capabilities: [],
            scope: null,
            instanceAdmin: false,
          },
        },
        () => 0,
      ),
    );
  });

  test("on a click the badge decides, not the person's role", async () => {
    await runWithIdentity(
      { userId: USER_1, teamId: TEAM_A, extension: badge() },
      async () => {
        const ctx = await requireCapability("control_apps");
        assert.equal(ctx.userId, USER_1);
        await assert.rejects(
          requireCapability("delete_apps"),
          withKey("access.permissionMissing"),
        );
        assert.equal(await hasCapability("deploy_apps"), false);
      },
    );
    await runWithIdentity(
      { userId: VIEWER, teamId: TEAM_A, extension: badge() },
      async () => {
        await requireCapability("control_apps");
      },
    );
  });

  test("the person must still be a member of the extension's team", async () => {
    await runWithIdentity(
      { userId: VIEWER, teamId: TEAM_B, extension: badge() },
      async () => {
        await assert.rejects(requireCapability("control_apps"));
      },
    );
  });

  test("a badge narrowed to projects drops team-wide capabilities", async () => {
    const scoped = badge({
      capability: "manage_monitoring",
      scope: PROJECT_SCOPE,
    });
    await runWithIdentity(
      { userId: USER_1, teamId: TEAM_A, extension: scoped },
      async () => {
        assert.deepEqual(narrowedScope(), PROJECT_SCOPE);
        await assert.rejects(
          requireCapability("manage_monitoring"),
          withKey("access.permissionMissing"),
        );
      },
    );
  });

  test("an activity names the person on a click, and the extension acting alone", async () => {
    await runWithIdentity(
      { userId: USER_1, teamId: TEAM_A, extension: badge() },
      async () => assert.equal(await actorName(), USER_1),
    );
    await runWithIdentity({ teamId: TEAM_A, extension: badge() }, async () =>
      assert.equal(await actorName(), "uptime"),
    );
  });

  test("an extension alone passes the gate of its badge and nothing a person passes", async () => {
    await runWithIdentity({ teamId: TEAM_A, extension: badge() }, async () => {
      assert.equal(await getCurrentUser(), null);
      const { userId } = await requireCapability("control_apps");
      assert.equal(userId, null);
      await assert.rejects(requireCapability("delete_apps"));
      await assert.rejects(requirePersonMembership());
      await assert.rejects(requireInstanceAdmin());
      await assert.rejects(listMyTeams());
    });
  });

  test("an extension holds no instance power and none of the person's host flags", async () => {
    await pg.query(
      `update users set can_expose_ports = true, can_mount_host_volumes = true,
       can_configure_traefik = true where id = $1`,
      [USER_1],
    );
    await runWithIdentity(
      { userId: USER_1, teamId: TEAM_A, extension: badge() },
      async () => {
        assert.equal(await isInstanceAdmin(), false);
        await assert.rejects(
          requireInstanceAdmin(),
          withKey("access.instanceAdminOnly"),
        );
        assert.equal(await canExposePorts(), false);
        assert.equal(await canMountHostVolumes(), false);
        assert.equal(await canConfigureTraefik(), false);
        assert.throws(() => requirePersonalSession("passkeys"));
      },
    );
  });

  test("the request cache never serves the person's capabilities to the badge", async () => {
    await withRequestCache(() =>
      runWithIdentity({ userId: USER_1, teamId: TEAM_A }, async () => {
        assert.equal(await hasCapability("delete_apps"), true);
        await runWithIdentity(
          { userId: USER_1, teamId: TEAM_A, extension: badge() },
          async () => {
            assert.equal(await hasCapability("delete_apps"), false);
          },
        );
      }),
    );
  });

  test("an extension sees only its own team", async () => {
    await runWithIdentity(
      { userId: USER_1, teamId: TEAM_A, extension: badge() },
      async () => {
        assert.deepEqual(
          (await listMyTeams()).map((t) => t.id),
          [TEAM_A],
        );
      },
    );
  });
});
