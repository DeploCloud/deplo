import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { runWithIdentity } from "../auth/request-context";
import { UserError } from "../i18n/user-error";
import { seedIdentity, TEAM_A, USER_1 } from "./identity-test-helpers";
import {
  listInstallations,
  registerInstallation,
  removeInstallation,
} from "./extension-installations";

const MEMBER = "user_member";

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
      { id: MEMBER, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
    ],
  });
});

const asAdmin = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const uptime = { slug: "uptime", version: "1.0.0", permissions: [] };
const withKey = (key: string) => (err: unknown) =>
  err instanceof UserError && err.key === key;

test("an installation keeps its manifest and who installed it", async () => {
  const row = await asAdmin(() =>
    registerInstallation({ manifest: uptime, verified: false }),
  );
  assert.equal(row.slug, "uptime");
  assert.equal(row.version, "1.0.0");
  assert.equal(row.status, "active");
  assert.equal(row.installedBy, USER_1);
  assert.deepEqual(row.manifest, uptime);
  assert.deepEqual(
    (await asAdmin(() => listInstallations())).map((r) => r.id),
    [row.id],
  );
});

test("a live slug is refused; once removed, a reinstall is a new row", async () => {
  const first = await asAdmin(() =>
    registerInstallation({ manifest: uptime, verified: true }),
  );
  await assert.rejects(
    asAdmin(() => registerInstallation({ manifest: uptime, verified: true })),
    withKey("instance.extensions.installed"),
  );
  await asAdmin(() => removeInstallation(first.id));
  const second = await asAdmin(() =>
    registerInstallation({
      manifest: { ...uptime, version: "1.1.0" },
      verified: true,
    }),
  );
  assert.notEqual(second.id, first.id);
  assert.deepEqual(
    (await asAdmin(() => listInstallations())).map((r) => r.id),
    [second.id],
  );
  const all = await asAdmin(() => listInstallations({ removed: true }));
  const old = all.find((r) => r.id === first.id);
  assert.equal(old?.status, "removed");
  assert.ok(old?.removedAt);
  await assert.rejects(
    asAdmin(() => removeInstallation(first.id)),
    withKey("instance.extensions.notFound"),
  );
});

test("a manifest without a usable slug or version is refused", async () => {
  for (const [manifest, key] of [
    [null, "instance.extensions.manifest"],
    [["uptime"], "instance.extensions.manifest"],
    [{ version: "1.0.0" }, "instance.extensions.slug"],
    [{ slug: "Up", version: "1.0.0" }, "instance.extensions.slug"],
    [{ slug: "uptime", version: "latest" }, "instance.extensions.version"],
  ] as const)
    await assert.rejects(
      asAdmin(() => registerInstallation({ manifest, verified: false })),
      withKey(key),
    );
  assert.equal(
    (await asAdmin(() => listInstallations({ removed: true }))).length,
    0,
  );
});

test("only an instance admin, never a team owner or an extension, touches the registry", async () => {
  const deny = withKey("access.instanceAdminOnly");
  await runWithIdentity({ userId: MEMBER, teamId: TEAM_A }, async () => {
    await assert.rejects(
      registerInstallation({ manifest: uptime, verified: true }),
      deny,
    );
    await assert.rejects(listInstallations(), deny);
  });
  const extension = {
    slug: "uptime",
    installationId: "ext_uptime",
    capability: "control_apps" as const,
    scope: null,
  };
  await runWithIdentity(
    { userId: USER_1, teamId: TEAM_A, extension },
    async () => {
      await assert.rejects(
        registerInstallation({ manifest: uptime, verified: true }),
        deny,
      );
      await assert.rejects(removeInstallation("ext_uptime"), deny);
    },
  );
});
