import { test } from "node:test";
import assert from "node:assert/strict";

import type { Manifest } from "@deplocloud/sdk/manifest";
import { runWithIdentity } from "../../auth/request-context";
import { getDb } from "../../db/client";
import { extensionUserGrants } from "../../db/schema/control-plane/extensions";
import { install } from "../../extensions/host/host-test-helpers";
import { UserError } from "../../i18n/user-error";
import {
  configuresExtensions,
  listConfigurableExtensions,
  listExtensions,
  setExtensionSettings,
  uninstallExtension,
} from "../extensions/packages";
import { TEAM_A } from "../identity-test-helpers";
import {
  extensionPermissionGroups,
  instancePermissionGroups,
  updateExtensionGrants,
} from "./extension-grants";
import { updateUserAdmin } from "../members/instance-users";
import {
  DBG_PERMISSIONS,
  MEMBER,
  REPORT,
  RUN,
  VIEWER,
  asOwner,
  click,
  db,
  dbg,
  extensionGrantsFixture,
} from "./extension-grants-test-helpers";

extensionGrantsFixture();

const dbgManifest = (over: Record<string, unknown> = {}) =>
  ({
    slug: "dbg",
    user_permissions: DBG_PERMISSIONS.map((u) => ({ ...u })),
    ...over,
  }) as unknown as Manifest;

const instanceGrants = async () =>
  (await db.select().from(extensionUserGrants))
    .map((g) => `${g.userId} ${g.permission}`)
    .sort();
const userAdmin = (userId: string, extensionGrants?: string[]) =>
  asOwner(() =>
    updateUserAdmin({
      userId,
      isInstanceAdmin: false,
      suspended: false,
      canExposePorts: false,
      canMountHostVolumes: false,
      extensionGrants,
    }),
  );

test("an instance admin gives an instance permission to one person, for every team", async () => {
  await install(dbg());
  await userAdmin(MEMBER, [RUN]);
  assert.equal(await click(MEMBER, "dbg.run"), null);
  assert.equal(
    await click(VIEWER, "dbg.run"),
    "the person lacks the function's permission",
  );
  // Left out, the grants stay; an empty list takes them away.
  await userAdmin(MEMBER);
  assert.deepEqual(await instanceGrants(), [`${MEMBER} ${RUN}`]);
  await userAdmin(MEMBER, []);
  assert.deepEqual(await instanceGrants(), []);
});

test("only an installed extension's instance permission can be given", async () => {
  await install(dbg());
  for (const name of [REPORT, "ext.gone.run"])
    await assert.rejects(
      userAdmin(MEMBER, [name]),
      (e) => e instanceof UserError && e.key === "members.roles.extensionGone",
    );
  assert.deepEqual(await instanceGrants(), []);
});

test("the person page lists only instance permissions", async () => {
  await install(dbg());
  const groups = await asOwner(() => instancePermissionGroups("en"));
  assert.deepEqual(
    groups.map((g) => g.permissions.map((p) => p.name)),
    [[RUN]],
  );
});

const SETTINGS = "ext.dbg.settings.write";
const withSettings = {
  settings: {
    url: { type: "string", label: "Address" },
    key: { type: "secret", label: "Key" },
  },
  user_permissions: undefined,
  actions: undefined,
  webhooks: [{ id: "in", label: "Incoming" }],
};

test("an instance admin lets one person change an extension's settings, and nothing else of it", async () => {
  const id = await install(dbg(withSettings));
  await install(dbg({ slug: "other", name: "Other", ...withSettings }));
  const groups = await asOwner(() => instancePermissionGroups("en"));
  assert.deepEqual(
    groups.map((g) => g.permissions.map((p) => [p.name, p.label])),
    [
      [[SETTINGS, "Change its settings"]],
      [["ext.other.settings.write", "Change its settings"]],
    ],
  );
  assert.deepEqual(await asOwner(() => extensionPermissionGroups("en")), []);

  const as = <T>(user: string, fn: () => Promise<T>, token?: object) =>
    runWithIdentity({ userId: user, teamId: TEAM_A, token } as never, fn);
  const change = (user: string, token?: object, of = id) =>
    as(
      user,
      () => setExtensionSettings(of, [{ name: "key", value: "s3cret" }]),
      token,
    );
  const gone = (e: unknown) =>
    e instanceof UserError && e.key === "instance.extensions.notFound";
  await assert.rejects(change(MEMBER), gone);
  assert.equal(await as(MEMBER, configuresExtensions), false);
  assert.equal(await asOwner(configuresExtensions), true);

  await userAdmin(MEMBER, [SETTINGS]);
  const after = await change(MEMBER);
  assert.deepEqual(
    [after.settings.find((s) => s.name === "key"), after.webhooks],
    [
      {
        name: "key",
        type: "secret",
        label: "Key",
        required: false,
        destination: false,
        set: true,
        value: null,
        allowPrivate: false,
      },
      [],
    ],
  );
  assert.deepEqual(
    (await as(MEMBER, listConfigurableExtensions)).map((e) => e.slug),
    ["dbg"],
  );
  assert.equal(await as(MEMBER, configuresExtensions), true);

  // Another extension, another person, their own API token and the admin's list stay closed.
  const [other] = (await asOwner(listExtensions)).filter(
    (e) => e.slug === "other",
  );
  await assert.rejects(change(MEMBER, undefined, other.id), gone);
  await assert.rejects(change(VIEWER), gone);
  await assert.rejects(
    change(MEMBER, { instanceAdmin: false, capabilities: [] }),
    gone,
  );
  await assert.rejects(as(MEMBER, listExtensions));
  await assert.rejects(as(MEMBER, () => uninstallExtension(id)));

  await userAdmin(MEMBER, []);
  await assert.rejects(change(MEMBER), gone);
});

test("the settings permission leaves with the settings, or with the extension", async () => {
  const id = await install(dbg(withSettings));
  await userAdmin(MEMBER, [SETTINGS]);
  const update = (over: Record<string, unknown>) =>
    getDb().transaction((tx) =>
      updateExtensionGrants(tx, dbgManifest(withSettings), dbgManifest(over)),
    );
  await update(withSettings);
  assert.deepEqual(await instanceGrants(), [`${MEMBER} ${SETTINGS}`]);
  await update({});
  assert.deepEqual(await instanceGrants(), []);
  await userAdmin(MEMBER, [SETTINGS]);
  await asOwner(() => uninstallExtension(id));
  assert.deepEqual(await instanceGrants(), []);
});

test("uninstalling takes instance permissions away; an update that drops one does too", async () => {
  const id = await install(dbg());
  await userAdmin(MEMBER, [RUN]);
  await getDb().transaction((tx) =>
    updateExtensionGrants(
      tx,
      dbgManifest(),
      dbgManifest({
        user_permissions: dbgManifest().user_permissions!.map((u) =>
          u.name === RUN ? { ...u, reach: "team" } : u,
        ),
      }),
    ),
  );
  assert.deepEqual(await instanceGrants(), []);
  await userAdmin(MEMBER, [RUN]);
  await asOwner(() => uninstallExtension(id));
  assert.deepEqual(await instanceGrants(), []);
});
