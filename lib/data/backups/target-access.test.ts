import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ADMIN,
  APP_IN_PRC,
  APP_OUT_PRC,
  DEV,
  PRC_IN,
  as,
  scopeTo,
  setupRoleScope,
} from "../role-scope/role-scope-test-helpers";
import {
  backupTargetInScope,
  filterBackupsToScope,
  requireBackupCapability,
} from "./target-access";

const h = setupRoleScope();

const grant = (cap: string) =>
  h.pg.exec(
    `insert into membership_capabilities (membership_id, capability)
     select id, '${cap}' from memberships where user_id = '${DEV}'`,
  );

const ROWS = [
  { id: "in", targetKind: "app" as const, appId: APP_IN_PRC },
  { id: "out", targetKind: "app" as const, appId: APP_OUT_PRC },
  { id: "db", targetKind: "database" as const, appId: null },
];

test("a scoped member sees only the backups of apps in their scope, a whole-team member sees all", async () => {
  assert.deepEqual(
    (await as(ADMIN, () => filterBackupsToScope(ROWS))).map((r) => r.id),
    ["in", "out", "db"],
  );
  assert.equal(
    await as(ADMIN, () => backupTargetInScope("database", "db_1")),
    true,
  );

  await scopeTo(h, { projects: [PRC_IN] });
  assert.deepEqual(
    (await as(DEV, () => filterBackupsToScope(ROWS))).map((r) => r.id),
    ["in"],
  );
  assert.equal(
    await as(DEV, () => backupTargetInScope("app", APP_IN_PRC)),
    true,
  );
  assert.equal(
    await as(DEV, () => backupTargetInScope("app", APP_OUT_PRC)),
    false,
  );
  assert.equal(
    await as(DEV, () => backupTargetInScope("database", "db_1")),
    false,
  );
});

test("the backups of an app in a folder nobody shared stay out of sight", async () => {
  await h.pg.exec(`
    insert into folders (id, team_id, name, owner_user_id, created_at, updated_at)
      select 'fld_private', team_id, 'Private', '${ADMIN}', now(), now()
      from apps where id = '${APP_OUT_PRC}';
    update apps set folder_id = 'fld_private' where id = '${APP_OUT_PRC}';`);
  const gone = { id: "gone", targetKind: "app" as const, appId: null };
  await as(DEV, async () => {
    assert.deepEqual(
      (await filterBackupsToScope([...ROWS, gone])).map((r) => r.id),
      ["in", "db", "gone"],
    );
    assert.equal(await backupTargetInScope("app", APP_OUT_PRC), false);
    assert.equal(await backupTargetInScope("app", "app_deleted"), true);
  });
  assert.equal(
    await as(ADMIN, () => backupTargetInScope("app", APP_OUT_PRC)),
    true,
  );
});

test("an app backup is gated on the app, anything else on the whole team", async () => {
  await grant("manage_backups");
  const db = { targetKind: "database" as const, appId: null };

  await as(DEV, () => requireBackupCapability(db, "manage_backups"));
  await assert.rejects(
    () => as(DEV, () => requireBackupCapability(db, "restore_backups")),
    /permission/,
  );

  await scopeTo(h, { projects: [PRC_IN] });
  const inApp = { targetKind: "app" as const, appId: APP_IN_PRC };
  await as(DEV, () => requireBackupCapability(inApp, "manage_backups"));
  await assert.rejects(
    () => as(DEV, () => requireBackupCapability(inApp, "restore_backups")),
    /permission/,
  );
  await assert.rejects(
    () =>
      as(DEV, () =>
        requireBackupCapability(
          { targetKind: "app", appId: APP_OUT_PRC },
          "manage_backups",
        ),
      ),
    /not found/i,
  );
  // Holding the capability is not enough: a database belongs to the whole team.
  await assert.rejects(
    () => as(DEV, () => requireBackupCapability(db, "manage_backups")),
    /not found/i,
  );
});
