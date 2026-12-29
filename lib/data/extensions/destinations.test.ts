import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";
import { desc, eq } from "drizzle-orm";

import { __setTestDb, __resetTestDb } from "../../db/client";
import {
  extensionDecisions,
  extensionDestinations,
  extensionInstallations,
  extensionSettings,
} from "../../db/schema/control-plane/extensions";
import { activities } from "../../db/schema/control-plane/activity";
import { users } from "../../db/schema/control-plane/identity";
import { runWithIdentity } from "../../auth/request-context";
import { makeTestDb, truncateAll, type TestDb } from "../../db/test-harness";
import { UserError } from "../../i18n/user-error";
import { nowIso } from "../../ids";
import {
  __resetDnsLookupForTest,
  __setDnsLookupForTest,
} from "../../outbound-url";
import { encryptSecret } from "../../crypto";
import { hostCall } from "../../extensions/host/sdk-host";
import { judge } from "../../extensions/judge";
import { openRun } from "../../extensions/judge/run";
import { ExtensionForbidden } from "../../extensions/judge/refusal";
import { type Run, type Trigger } from "../../extensions/judge/run";
import {
  approveDestination,
  listDestinations,
  MAX_APPROVED_DESTINATIONS,
  removeDestination,
} from "./destinations";
import { listExtensions } from "./packages";
import { deleteKeptData, keptData } from "./storage/removed";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "../identity-test-helpers";
import {
  grantInstance,
  HOSTING_EXT,
  seedHostingExtension,
  seedProfile,
  withInstanceBadge,
} from "../instance-actions/instance-test-helpers";

const STAFF = "user_staff";
const SLUG = "hosting";
const BILLING = "https://billing.example.com";
const LAN = "https://10.1.2.3";

let db: TestDb;
let pg: PGlite;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  __resetDnsLookupForTest();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  await truncateAll(pg);
  __setDnsLookupForTest(async (host) => [
    { address: host.endsWith(".lan") ? "192.168.1.9" : "93.184.216.34" },
  ]);
  await seedProfile("hosting");
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: STAFF, teamId: TEAM_B, role: "viewer" },
    ],
  });
  await db.update(users).set({ twoFactorEnabled: true });
  await grantInstance(db, STAFF);
  await seedHostingExtension(db, [
    "destinations.approve",
    "net.fetch.approved",
    "net.fetch: fixed.example.com",
    "net.fetch.configurable: target",
  ]);
});

const click = (userId = STAFF) =>
  openRun({
    installationId: HOSTING_EXT,
    trigger: "ui",
    teamId: TEAM_B,
    mainAction: "staff",
    userId,
  });
const alone = (trigger: Trigger = "cron") =>
  openRun({
    installationId: HOSTING_EXT,
    trigger,
    teamId: null,
    mainAction: "tick",
  });
const manifestOf = async () =>
  (await db.select().from(extensionInstallations))[0].manifest as never;
const call = async (run: Run, input: unknown) =>
  hostCall(
    { run, manifest: await manifestOf(), calls: 0, toasts: [] },
    "destinations.approve",
    JSON.stringify(input),
  );
const code = async (run: Run, input: unknown) => {
  const r = await call(run, input);
  return r.ok ? "ok" : r.code;
};
const approve = async (origin: string, more = {}, userId = STAFF) =>
  code(await click(userId), { op: "approve", origin, ...more });
const origins = async () => {
  const r = await call(await alone(), { op: "list" });
  assert.ok(r.ok);
  return (r.value as { origin: string }[]).map((d) => d.origin);
};
// Whether the Judge lets a fetch leave, and whether it may reach a private address.
const fetching = async (url: string) => {
  try {
    const d = await judge(await alone(), {
      action: "net.fetch",
      teamId: null,
      target: url,
    });
    return d.privateToo ? "private too" : "public";
  } catch (e) {
    assert.ok(e instanceof ExtensionForbidden);
    return "refused";
  }
};
const patch = (set: Partial<typeof extensionInstallations.$inferInsert>) =>
  db
    .update(extensionInstallations)
    .set(set)
    .where(eq(extensionInstallations.id, HOSTING_EXT));

test("a fetch to an approved origin leaves, to another port, scheme or name it does not", async () => {
  assert.equal(await fetching(`${BILLING}/cb`), "refused");
  assert.equal(await approve(BILLING), "ok");
  assert.equal(await fetching(`${BILLING}/cb?a=1`), "public");
  for (const url of [
    "https://billing.example.com:8443/cb",
    "http://billing.example.com/cb",
    "https://a.billing.example.com/cb",
    "https://billing.example.com.evil.example/cb",
    "https://user@billing.example.com/cb",
  ])
    assert.equal(await fetching(url), "refused", url);
});

test("a removed origin is refused at the next call, and removing needs no click", async () => {
  await approve(BILLING);
  const run = await alone();
  const fetchOnce = () =>
    judge(run, { action: "net.fetch", teamId: null, target: BILLING });
  await fetchOnce();
  const gone = await call(await alone("webhook"), {
    op: "remove",
    origin: BILLING,
  });
  assert.deepEqual(gone, { ok: true, value: [] });
  await assert.rejects(fetchOnce(), ExtensionForbidden);
});

test("approve from a cron, an event or a webhook is refused, and the log says why", async () => {
  for (const trigger of ["cron", "event", "webhook"] as const) {
    assert.equal(
      await code(await alone(trigger), { op: "approve", origin: BILLING }),
      "BAD_INPUT",
    );
    const [row] = await db
      .select()
      .from(extensionDecisions)
      .orderBy(desc(extensionDecisions.seq))
      .limit(1);
    assert.deepEqual(
      [row.decision, row.reason, row.target],
      ["deny", "only a person's click approves an address", BILLING],
    );
  }
  assert.deepEqual(await origins(), []);
});

test("the 21st origin is refused; approving one again changes nothing", async () => {
  const nth = (i: number) => `https://b${i}.example.com`;
  // Together, so the cap holds against two clicks at once.
  const results = await Promise.all(
    Array.from({ length: MAX_APPROVED_DESTINATIONS + 1 }, (_, i) =>
      approve(nth(i)),
    ),
  );
  assert.equal(results.filter((r) => r === "ok").length, 20);
  assert.equal(results.filter((r) => r === "BAD_INPUT").length, 1);
  const before = await db.select().from(extensionDestinations);
  assert.equal(before.length, 20);
  assert.equal(await approve(before[3].origin, {}, USER_1), "ok");
  assert.deepEqual(await db.select().from(extensionDestinations), before);
});

test("http, a path, a query or credentials in the origin are BAD_INPUT", async () => {
  for (const origin of [
    "http://billing.example.com",
    `${BILLING}/cb`,
    `${BILLING}/`,
    `${BILLING}?a=1`,
    "https://user:pw@billing.example.com",
    "https://Billing.example.com",
    "https://billing.example.com:443",
    "billing.example.com",
    "",
  ]) {
    assert.equal(await approve(origin), "BAD_INPUT", origin);
    // The data layer says no by itself too.
    await assert.rejects(
      withInstanceBadge("destinations.approve", () =>
        approveDestination(SLUG, { origin }, { userId: STAFF }),
      ),
      UserError,
    );
  }
  assert.deepEqual(await origins(), []);
});

test("a private address needs an instance admin's click", async () => {
  assert.equal(await approve(LAN), "BAD_INPUT");
  assert.equal(await approve("https://billing.lan"), "BAD_INPUT");
  assert.equal(await approve(LAN, { allowPrivate: true }), "FORBIDDEN");
  // Whoever is no admin opens nothing private by asking for it on a public name either.
  assert.equal(await approve(BILLING, { allowPrivate: true }), "FORBIDDEN");
  assert.deepEqual(await origins(), []);
  assert.equal(await approve(LAN, { allowPrivate: true }, USER_1), "ok");
  assert.equal(await fetching(`${LAN}/cb`), "private too");
  const [row] = await db.select().from(extensionDestinations);
  assert.deepEqual([row.approvedBy, row.allowPrivate], [USER_1, true]);
});

test("approving again turns private on and off in place, by the rules of the first time", async () => {
  const saved = async () =>
    (await db.select().from(extensionDestinations)).map((d) => [
      d.origin,
      d.allowPrivate,
      d.approvedBy,
    ]);
  await approve(BILLING);
  assert.equal(await approve(BILLING, { allowPrivate: true }), "FORBIDDEN");
  assert.deepEqual(await saved(), [[BILLING, false, STAFF]]);
  assert.equal(await approve(BILLING, { allowPrivate: true }, USER_1), "ok");
  assert.deepEqual(await saved(), [[BILLING, true, USER_1]]);
  assert.equal(await approve(BILLING, { allowPrivate: true }), "ok");
  assert.deepEqual(await saved(), [[BILLING, true, USER_1]]);
  assert.equal(await approve(BILLING), "ok");
  assert.deepEqual(await saved(), [[BILLING, false, STAFF]]);
  assert.equal(await fetching(BILLING), "public");

  await approve(LAN, { allowPrivate: true }, USER_1);
  assert.equal(await approve(LAN, {}, USER_1), "BAD_INPUT");
  assert.equal(await fetching(LAN), "private too");
});

test("at the cap, an approved origin still changes", async () => {
  for (let i = 0; i < MAX_APPROVED_DESTINATIONS; i++)
    await approve(`https://b${i}.example.com`);
  assert.equal(
    await approve("https://b3.example.com", { allowPrivate: true }, USER_1),
    "ok",
  );
  assert.equal(await fetching("https://b3.example.com"), "private too");
});

test("the Activity names who approved or removed an address, and says when private ones are let in", async () => {
  await db.update(users).set({ name: "Anna" }).where(eq(users.id, USER_1));
  await approve(BILLING, {}, USER_1);
  await approve(BILLING, {}, USER_1);
  await approve(BILLING, { allowPrivate: true }, USER_1);
  await approve(LAN);
  const remove = async (run: Run, origin: string) =>
    call(run, { op: "remove", origin });
  await remove(await click(USER_1), BILLING);
  await remove(await alone(), BILLING);
  const rows = await db.select().from(activities).orderBy(activities.seq);
  assert.deepEqual(
    rows.map((a) => [
      a.messageKey,
      a.message,
      a.actor,
      a.actorExtension,
      a.teamId,
    ]),
    [
      [
        "instance.extensionDestinationApproved",
        `Let the hosting extension send requests to ${BILLING}`,
      ],
      [
        "instance.extensionDestinationApprovedPrivate",
        `Let the hosting extension send requests to ${BILLING}, private addresses included`,
      ],
      [
        "instance.extensionDestinationRemoved",
        `Stopped the hosting extension from sending requests to ${BILLING}`,
      ],
    ].map((r) => [...r, "Anna", SLUG, null]),
  );
});

test("an uploaded extension never fetches through an approved origin, whatever its row says", async () => {
  await approve(BILLING);
  await patch({ origin: "upload" });
  assert.equal(await fetching(BILLING), "refused");
  assert.equal(await approve("https://other.example.com"), "FORBIDDEN");
  await patch({ origin: "profile", signedBy: "development" });
  assert.equal(await fetching(BILLING), "refused");
  await patch({ signedBy: "production" });
  assert.equal(await fetching(BILLING), "public");
  (globalThis as Record<symbol, unknown>)[
    Symbol.for("deplo.instance-profile")
  ] = "standard";
  assert.equal(await fetching(BILLING), "refused");
});

test("an approved origin of another extension opens nothing here", async () => {
  await db.insert(extensionDestinations).values({
    slug: "other",
    origin: BILLING,
    approvedBy: USER_1,
    approvedAt: nowIso(),
  });
  assert.equal(await fetching(BILLING), "refused");
  assert.deepEqual(await origins(), []);
});

test("today's fixed and configurable destinations are judged as before", async () => {
  const manifest = (await manifestOf()) as object;
  await patch({
    origin: "upload",
    manifest: {
      ...manifest,
      settings: { target: { type: "url", label: "Target" } },
    },
  });
  await db.insert(extensionSettings).values({
    slug: SLUG,
    name: "target",
    type: "url",
    valueEnc: encryptSecret("https://set.example.com:8443/hook"),
    allowPrivate: true,
    updatedAt: nowIso(),
  });
  assert.equal(await fetching("https://fixed.example.com/x"), "public");
  assert.equal(await fetching("https://fixed.example.com:8443/x"), "refused");
  assert.equal(await fetching("https://set.example.com:8443/y"), "private too");
  assert.equal(await fetching("https://set.example.com/y"), "refused");
});

test("every door asks for the extension's own badge", async () => {
  const doors = [
    () => listDestinations(SLUG),
    () => removeDestination(SLUG, BILLING),
    () => approveDestination(SLUG, { origin: BILLING }, { userId: USER_1 }),
  ];
  const refused = (e: unknown) =>
    e instanceof UserError && e.key === "access.instanceAdminOnly";
  for (const door of doors) {
    await assert.rejects(door, refused);
    await assert.rejects(withInstanceBadge("users.provision", door), refused);
  }
  await assert.rejects(
    withInstanceBadge("destinations.approve", () => listDestinations("other")),
    refused,
  );
});

test("the approved addresses go with the extension's data", async () => {
  await approve(BILLING);
  assert.ok((await keptData()).has(SLUG));
  await deleteKeptData(SLUG, "Hosting");
  assert.deepEqual(await db.select().from(extensionDestinations), []);
  assert.ok(!(await keptData()).has(SLUG));
});

test("the list shows approved addresses, none yet, or null when the manifest asks for none", async () => {
  const listed = () =>
    runWithIdentity({ userId: USER_1, teamId: TEAM_A }, async () =>
      (await listExtensions())[0].approvedDestinations?.map((d) => d.origin),
    );
  const manifest = {
    ...((await manifestOf()) as object),
    author: { name: "Acme Labs" },
  };
  await patch({ manifest });
  assert.deepEqual(await listed(), []);
  await approve(BILLING);
  assert.deepEqual(await listed(), [BILLING]);
  await patch({ manifest: { ...manifest, permissions: [] } });
  assert.equal(await listed(), undefined);
});
