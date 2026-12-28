import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import type { PGlite } from "@electric-sql/pglite";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { users } from "../../db/schema/control-plane/identity";
import { apps, appTraefikLabels } from "../../db/schema/control-plane/apps";
import { runWithIdentity } from "../../auth/request-context";
import { ALL_CAPABILITIES } from "../../types/identity";
import { seedIdentity, USER_1, TEAM_A, TEAM_B } from "../identity-test-helpers";
import { seedServer, seedApp } from "../app-graph-test-helpers";
import {
  appTraefikOverrides,
  authorizeComposeTraefik,
  getAppTraefikLabels,
  setAppTraefikLabels,
} from "./traefik-labels";
import { updateAppSource } from "./source";
import { assertComposeSavable } from "./source-guards";
import { UserError } from "../../i18n/user-error";
import { runWithLocale } from "../../i18n/request-locale";
import { updateUserAdmin } from "../members/instance-users";

let db: TestDb;
let pg: PGlite;
const setProfile = (profile: "hosting" | "standard" | undefined) => {
  (globalThis as Record<symbol, unknown>)[
    Symbol.for("deplo.instance-profile")
  ] = profile;
};
const label = { key: "traefik.enable", value: "false" };
const asUser = <T>(fn: () => T) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});
after(async () => {
  __resetTestDb();
  await pg.close();
});
beforeEach(async () => {
  setProfile(undefined);
  await pg.exec(
    "TRUNCATE apps, servers, users, teams RESTART IDENTITY CASCADE",
  );
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: false },
      { id: "other", teamId: TEAM_B, role: "owner", isInstanceAdmin: false },
      { id: "admin", teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
    ],
  });
  await seedServer(db);
  await seedApp(db, { id: "app1", source: "docker-image" });
  await seedApp(db, { id: "app2", source: "docker-image", teamId: TEAM_B });
});

test("team owners cannot configure proxy labels or grant themselves permission", async () => {
  await asUser(async () => {
    await assert.rejects(
      setAppTraefikLabels("app1", [label]),
      /Configure Traefik/,
    );
    await assert.rejects(
      updateUserAdmin({
        userId: USER_1,
        isInstanceAdmin: false,
        suspended: false,
        canExposePorts: false,
        canMountHostVolumes: false,
        canConfigureTraefik: true,
      }),
    );
  });
  assert.equal((await db.select().from(appTraefikLabels)).length, 0);
});

test("a compose that reaches the server is refused whole in the reader's language", async () => {
  await runWithLocale("it", () =>
    asUser(() =>
      assert.rejects(
        assertComposeSavable(
          "services:\n  a:\n    image: x\n    privileged: true\n    volumes: ['/:/h', 'v:/d']\n    networks: [n]\nvolumes:\n  v: { external: true }\nnetworks:\n  n: { external: true }\n",
        ),
        (e: unknown) => {
          assert.ok(e instanceof UserError);
          assert.match(
            e.localized,
            /questa usa una cartella del server, `privileged`, un volume non dichiarato, una rete fuori da questa App\./,
          );
          assert.match(
            e.message,
            /this one uses a folder on the server, `privileged`, a volume/,
          );
          return true;
        },
      ),
    ),
  );
});

test("instance admins can delegate; delegated users remain limited to their apps", async () => {
  await runWithIdentity({ userId: "admin", teamId: TEAM_A }, () =>
    updateUserAdmin({
      userId: USER_1,
      isInstanceAdmin: false,
      suspended: false,
      canExposePorts: false,
      canMountHostVolumes: false,
      canConfigureTraefik: true,
    }),
  );
  await asUser(async () => {
    await setAppTraefikLabels("app1", [label]);
    assert.deepEqual(await getAppTraefikLabels("app1"), [label]);
    await assert.rejects(setAppTraefikLabels("app2", [label]));
    await assert.rejects(getAppTraefikLabels("app2"));
  });
  const [app] = await db.select().from(apps).where(eq(apps.id, "app1"));
  assert.equal(app.traefikLabelsBy, USER_1);
  assert.ok(app.pendingChangesAt);
  assert.deepEqual(await appTraefikOverrides("app1"), {
    allowTraefikLabels: true,
    traefikLabels: [label],
    ownNamesOnly: false,
  });
});

test("revocation, suspension and deletion invalidate background routing authorization", async () => {
  await db
    .update(users)
    .set({ canConfigureTraefik: true })
    .where(eq(users.id, USER_1));
  await asUser(() => setAppTraefikLabels("app1", [label]));
  await db
    .update(users)
    .set({ canConfigureTraefik: false })
    .where(eq(users.id, USER_1));
  await assert.rejects(appTraefikOverrides("app1"), /no longer/);
  await db
    .update(users)
    .set({ canConfigureTraefik: true, suspended: true })
    .where(eq(users.id, USER_1));
  await assert.rejects(appTraefikOverrides("app1"), /no longer/);
  await db.delete(users).where(eq(users.id, USER_1));
  await assert.rejects(appTraefikOverrides("app1"), /no longer/);
});

test("a token narrowed to some projects cannot configure proxy labels", async () => {
  await db
    .update(users)
    .set({ canConfigureTraefik: true })
    .where(eq(users.id, USER_1));
  const token = {
    id: "tok_test",
    capabilities: [...ALL_CAPABILITIES],
    scope: {
      teamIds: [TEAM_A],
      wholeTeamIds: [],
      projectIds: ["prc_x"],
      folderIds: [],
      appIds: ["app1"],
      appProjectIds: [],
    },
    instanceAdmin: false,
  };
  await runWithIdentity({ userId: USER_1, teamId: TEAM_A, token }, () =>
    assert.rejects(setAppTraefikLabels("app1", [label]), /Configure Traefik/),
  );
  assert.equal((await db.select().from(appTraefikLabels)).length, 0);
});

test("previews never inherit custom routing", async () => {
  await db
    .update(users)
    .set({ canConfigureTraefik: true })
    .where(eq(users.id, USER_1));
  await asUser(() => setAppTraefikLabels("app1", [label]));
  assert.deepEqual(await appTraefikOverrides("app1", true), {
    allowTraefikLabels: false,
    traefikLabels: [],
    ownNamesOnly: false,
  });
});

test("repeated saves replace labels, validation is atomic, empty restores defaults", async () => {
  await db
    .update(users)
    .set({ canConfigureTraefik: true })
    .where(eq(users.id, USER_1));
  await asUser(async () => {
    await setAppTraefikLabels("app1", [label]);
    await setAppTraefikLabels("app1", [label]);
    await assert.rejects(
      setAppTraefikLabels("app1", [{ key: "deplo.project", value: "victim" }]),
    );
    assert.deepEqual(await getAppTraefikLabels("app1"), [label]);
    await setAppTraefikLabels("app1", []);
  });
  assert.deepEqual(await appTraefikOverrides("app1"), {
    allowTraefikLabels: false,
    traefikLabels: [],
    ownNamesOnly: false,
  });
});

test("Compose labels require the grant; plain Compose does not", async () => {
  const compose =
    "services:\n  web:\n    image: nginx\n    labels:\n      traefik.enable: false\n";
  await asUser(async () => {
    assert.equal(
      await authorizeComposeTraefik("services:\n  web:\n    image: nginx\n"),
      null,
    );
    await assert.rejects(authorizeComposeTraefik(compose), /Configure Traefik/);
  });
  await db
    .update(users)
    .set({ canConfigureTraefik: true })
    .where(eq(users.id, USER_1));
  assert.equal(await asUser(() => authorizeComposeTraefik(compose)), USER_1);
});

test("deleting an app deletes its labels", async () => {
  await runWithIdentity({ userId: "admin", teamId: TEAM_A }, () =>
    setAppTraefikLabels("app1", [label]),
  );
  await db.delete(apps).where(eq(apps.id, "app1"));
  assert.equal((await db.select().from(appTraefikLabels)).length, 0);
});

test("clearing an unused Compose field preserves editor authorization", async () => {
  await db
    .update(users)
    .set({ canConfigureTraefik: true })
    .where(eq(users.id, USER_1));
  await asUser(async () => {
    await setAppTraefikLabels("app1", [label]);
    await updateAppSource("app1", {
      source: "docker-image",
      repo: null,
      dockerImage: "nginx:alpine",
      compose: "",
    });
  });
  assert.deepEqual(await appTraefikOverrides("app1"), {
    allowTraefikLabels: true,
    traefikLabels: [label],
    ownNamesOnly: false,
  });
});

test("a label naming another App's router is refused at save with the hosting profile", async () => {
  setProfile("hosting");
  await db
    .update(users)
    .set({ canConfigureTraefik: true })
    .where(eq(users.id, USER_1));
  const [{ slug }] = await db
    .select({ slug: apps.slug })
    .from(apps)
    .where(eq(apps.id, "app1"));
  const rule = (name: string) => ({
    key: `traefik.http.routers.${name}.rule`,
    value: "Host(`shop.acme.com`)",
  });
  const compose = (name: string) =>
    `services:\n  web:\n    image: nginx\n    labels:\n      ${rule(name).key}: x\n`;
  await asUser(async () => {
    await assert.rejects(
      setAppTraefikLabels("app1", [rule("deplo-victim__1")]),
      /belongs to another App/,
    );
    await setAppTraefikLabels("app1", [rule(`deplo-${slug}`)]);
    await assert.rejects(
      authorizeComposeTraefik(compose("deplo-victim")),
      /belongs to another App/,
    );
    await assert.rejects(
      updateAppSource("app1", {
        source: "compose",
        repo: null,
        dockerImage: null,
        compose: compose("deplo-victim"),
      }),
      /belongs to another App/,
    );
    await authorizeComposeTraefik(compose(`deplo-${slug}-web-x`), slug);
  });
});

test("a standard Deplo keeps saving and rendering a label on another App's router", async () => {
  setProfile("standard");
  await db
    .update(users)
    .set({ canConfigureTraefik: true })
    .where(eq(users.id, USER_1));
  const other = { key: "traefik.http.routers.deplo-web.priority", value: "5" };
  const compose = `services:\n  web:\n    image: nginx\n    labels:\n      ${other.key}: "5"\n`;
  await asUser(async () => {
    await setAppTraefikLabels("app1", [other]);
    assert.equal(await authorizeComposeTraefik(compose, "shop"), USER_1);
  });
  assert.equal((await appTraefikOverrides("app1")).ownNamesOnly, false);
  setProfile("hosting");
  assert.equal((await appTraefikOverrides("app1")).ownNamesOnly, true);
  assert.equal((await appTraefikOverrides("app1", true)).ownNamesOnly, true);
  assert.equal((await appTraefikOverrides("app2")).ownNamesOnly, true);
});
