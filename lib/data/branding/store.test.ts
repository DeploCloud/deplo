import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { GET } from "@/app/api/brand/[image]/route";
import { makeTestDb, type TestDb } from "../../db/test-harness";
import { __setTestDb, __resetTestDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import { runWithIdentity } from "../../auth/request-context";
import { __resetBrandForTest, brandName } from "../../branding/current";
import { messagesFor } from "../../i18n/catalog";
import { translateError } from "../../i18n/user-error";
import {
  seedIdentity,
  TEAM_A,
  TRUNCATE_IDENTITY,
  USER_1,
} from "../identity-test-helpers";
import { getPublicBrand, loadBrand, updateInstanceBranding } from "./store";

const STAFF = "user_staff";
const SVG = `data:image/svg+xml;base64,${Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><script>alert(1)</script></svg>',
).toString("base64")}`;

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetBrandForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  __resetBrandForTest();
  await pg.exec(`truncate table instance_branding, activities restart identity cascade;
    ${TRUNCATE_IDENTITY}`);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner", isInstanceAdmin: true },
      {
        id: STAFF,
        teamId: TEAM_A,
        role: "member",
        isInstanceAdmin: false,
      },
    ],
  });
});

const admin = <T>(fn: () => Promise<T>) =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);
const image = (kind: string, v = "") =>
  GET(new Request(`http://deplo:3000/api/brand/${kind}?v=${v}`), {
    params: Promise.resolve({ image: kind }),
  });

describe("the instance brand (DEP-297)", () => {
  test("is Deplo, with Powered by and docs links on, until someone sets one", async () => {
    const brand = await getPublicBrand();
    assert.equal(brand.name, "Deplo");
    assert.equal(brand.docsLinks, true);
    assert.equal(brand.whiteLabeled, false);
    assert.equal(brand.showPoweredBy, false);
  });

  test("only an instance admin writes it, in the data layer", async () => {
    await assert.rejects(
      runWithIdentity({ userId: STAFF, teamId: TEAM_A }, () =>
        updateInstanceBranding({ name: "Acme Cloud" }),
      ),
      (e: { key?: string }) => e.key === "access.instanceAdminOnly",
    );
    assert.equal((await getPublicBrand()).name, "Deplo");
  });

  test("a new name is in every message at once, and in Activity", async () => {
    const saved = await admin(() =>
      updateInstanceBranding({ name: "  Acme Cloud ", poweredBy: false }),
    );
    assert.equal(saved.name, "Acme Cloud");
    assert.equal(saved.whiteLabeled, true);
    assert.equal(brandName(), "Acme Cloud");
    assert.match(messagesFor("it").shell.home, /Acme Cloud/);
    assert.match(
      translateError("en", "instance.update.startFailed"),
      /^Acme Cloud /,
    );
    assert.equal((await db.select().from(activities)).length, 1);

    __resetBrandForTest();
    assert.equal(brandName(), "Deplo");
    await loadBrand();
    assert.equal(brandName(), "Acme Cloud");

    await admin(() => updateInstanceBranding({ name: "" }));
    assert.equal(brandName(), "Deplo");
  });

  test("refuses a link that is not one, and an image that is not an image", async () => {
    await assert.rejects(
      admin(() =>
        updateInstanceBranding({ supportUrl: "javascript:alert(1)" }),
      ),
      (e: { key?: string }) => e.key === "instance.branding.badUrl",
    );
    await assert.rejects(
      admin(() =>
        updateInstanceBranding({ icon: "data:text/html;base64,PGI+" }),
      ),
      (e: { key?: string }) => e.key === "instance.branding.imageUnsupported",
    );
    await assert.rejects(
      admin(() => updateInstanceBranding({ senderAddress: "not an address" })),
      (e: { key?: string }) => e.key === "instance.branding.badAddress",
    );
  });

  test("the public route serves an SVG under the sandbox CSP, and 404 once it is cleared", async () => {
    assert.equal((await image("icon")).status, 404);
    const saved = await admin(() => updateInstanceBranding({ icon: SVG }));
    assert.match(saved.icon ?? "", /^\/api\/brand\/icon\?v=/);
    assert.equal(saved.showPoweredBy, true);
    const v = new URL(saved.icon!, "http://x").searchParams.get("v")!;
    const res = await image("icon", v);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/svg+xml");
    assert.match(res.headers.get("content-security-policy") ?? "", /sandbox/);
    assert.match(res.headers.get("cache-control") ?? "", /immutable/);
    assert.equal((await image("anything")).status, 404);

    await admin(() => updateInstanceBranding({ icon: null }));
    assert.equal((await image("icon")).status, 404);
  });
});
