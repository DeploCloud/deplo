import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  notificationAlerts,
  notificationChannels,
  pushSubscriptions,
} from "../db/schema/control-plane/notifications";
import { runWithIdentity } from "../auth/request-context";
import { DEFAULT_ALERTS } from "../alerts";
import { ALL_ALERTS } from "../types/notification";
import type { NotificationChannelInput } from "../types/notification";
import { ALL_CAPABILITIES } from "../types/identity";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "./leaf-test-helpers";

const USER_2 = "user_2";
import {
  channelsForAlert,
  deleteNotificationChannel,
  listNotificationChannels,
  parseChannelInput,
  deliveryReason,
  saveNotificationChannel,
  sendTestNotification,
  subscribeWebPush,
  teamPushChannel,
} from "./notifications";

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
  await pg.exec(
    `truncate table activities, notification_alerts, notification_channels, push_subscriptions, users, teams restart identity cascade;`,
  );
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: USER_2, teamId: TEAM_B, role: "owner" },
    ],
  });
});

const asUser1 = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

function draft(
  over: Partial<NotificationChannelInput> = {},
): NotificationChannelInput {
  return {
    kind: "discord",
    name: "",
    enabled: true,
    url: "https://discord/hook",
    target: "",
    emailFrom: "",
    emailProvider: "resend",
    smtpHost: "",
    smtpPort: 587,
    smtpUser: "",
    alerts: ["deployment_failed", "backup_failed"],
    ...over,
  } as NotificationChannelInput;
}

test("a team with nothing configured has no channels", async () => {
  await asUser1(async () => {
    assert.deepEqual(await listNotificationChannels(), []);
  });
});

test("a saved channel round-trips, with its credentials reduced to bits", async () => {
  await asUser1(async () => {
    await saveNotificationChannel(
      null,
      draft({
        kind: "telegram",
        name: "On-call",
        url: "",
        target: "-100123",
        secrets: { secret: "123:ABC" },
      }),
    );
    const [got] = await listNotificationChannels();
    assert.equal(got.kind, "telegram");
    assert.equal(got.name, "On-call");
    assert.equal(got.target, "-100123");
    assert.equal(got.secretSet, true, "a stored credential is one bit");
    assert.deepEqual(got.alerts, ["deployment_failed", "backup_failed"]);
    assert.ok(got.id.startsWith("chan_"));
  });
});

test("the same kind can be added twice, each with its own alerts", async () => {
  await asUser1(async () => {
    await saveNotificationChannel(
      null,
      draft({ name: "Everything", alerts: [...ALL_ALERTS] }),
    );
    await saveNotificationChannel(
      null,
      draft({
        name: "Failures only",
        url: "https://discord/other",
        alerts: ["deployment_failed"],
      }),
    );
    const got = await listNotificationChannels();
    assert.equal(got.length, 2);
    assert.deepEqual(
      got.map((c) => c.kind),
      ["discord", "discord"],
    );
    assert.notEqual(got[0].id, got[1].id);
  });
  assert.equal((await channelsForAlert(TEAM_A, "deployment_failed")).length, 2);
  assert.equal(
    (await channelsForAlert(TEAM_A, "deployment_succeeded")).length,
    1,
    "only the channel that subscribed to it",
  );
});

test("a channel with NO alert rows lands on the catalog defaults", async () => {
  let id = "";
  await asUser1(async () => {
    id = (await saveNotificationChannel(null, draft())).id;
  });
  await db
    .delete(notificationAlerts)
    .where(eq(notificationAlerts.channelId, id));
  await asUser1(async () => {
    const [got] = await listNotificationChannels();
    assert.deepEqual(got.alerts, DEFAULT_ALERTS);
  });
});

test("one save writes one row per catalog key, for that channel only", async () => {
  await asUser1(async () => {
    await saveNotificationChannel(null, draft());
    await saveNotificationChannel(null, draft({ url: "https://discord/two" }));
  });
  const rows = await db.select().from(notificationAlerts);
  assert.equal(rows.length, ALL_ALERTS.length * 2);
});

test("deleting a channel takes its alert rows with it", async () => {
  let keep = "";
  await asUser1(async () => {
    const a = await saveNotificationChannel(null, draft());
    keep = (await saveNotificationChannel(null, draft({ url: "https://d/2" })))
      .id;
    await deleteNotificationChannel(a.id);
  });
  assert.deepEqual(
    (
      await pg.query<{ message_key: string }>(
        `select message_key from activities where message_key like 'notifications.%' order by seq`,
      )
    ).rows.map((r) => r.message_key),
    ["notifications.created", "notifications.created", "notifications.deleted"],
  );
  const [unnamed] = (
    await pg.query<{ message: string }>(
      `select message from activities where message_key = 'notifications.created' limit 1`,
    )
  ).rows;
  assert.equal(unnamed?.message, "Added notification channel discord");
  const rows = await db.select().from(notificationAlerts);
  assert.equal(rows.length, ALL_ALERTS.length);
  assert.ok(
    rows.every((r) => r.channelId === keep),
    "the FK cascade did it, not application code",
  );
});

test("the kind is frozen once the channel exists", async () => {
  await asUser1(async () => {
    const saved = await saveNotificationChannel(null, draft());
    await saveNotificationChannel(saved.id, draft({ kind: "slack" }));
    const [got] = await listNotificationChannels();
    assert.equal(got.kind, "discord");
  });
});

test("an empty secret keeps the stored ciphertext; a new one replaces it", async () => {
  let id = "";
  await asUser1(async () => {
    id = (
      await saveNotificationChannel(
        null,
        draft({
          kind: "telegram",
          url: "",
          target: "-100123",
          secrets: { secret: "tok" },
        }),
      )
    ).id;
  });
  const before = (await db.select().from(notificationChannels))[0]!;

  await asUser1(() =>
    saveNotificationChannel(
      id,
      draft({
        kind: "telegram",
        url: "",
        target: "-100123",
        name: "Ops room",
        secrets: {},
      }),
    ),
  );
  const kept = (await db.select().from(notificationChannels))[0]!;
  assert.equal(kept.name, "Ops room");
  assert.equal(kept.secretEnc, before.secretEnc);
  assert.notEqual(kept.secretEnc, "");

  await asUser1(() =>
    saveNotificationChannel(
      id,
      draft({
        kind: "telegram",
        url: "",
        target: "-100123",
        secrets: { secret: "other" },
      }),
    ),
  );
  const changed = (await db.select().from(notificationChannels))[0]!;
  assert.notEqual(changed.secretEnc, before.secretEnc);
});

test("a stored token is never forwarded to an address that just changed", async () => {
  let id = "";
  await asUser1(async () => {
    id = (
      await saveNotificationChannel(
        null,
        draft({
          kind: "email",
          url: "",
          target: "ops@example.com",
          emailProvider: "smtp",
          smtpHost: "203.0.113.10",
          secrets: { secret: "tok" },
        }),
      )
    ).id;
  });
  const before = (await db.select().from(notificationChannels))[0]!;

  await assert.rejects(
    () =>
      asUser1(() =>
        saveNotificationChannel(
          id,
          draft({
            kind: "email",
            url: "",
            target: "ops@example.com",
            emailProvider: "smtp",
            smtpHost: "203.0.113.11",
            secrets: {},
          }),
        ),
      ),
    /enter this channel's token or password again/,
  );
  const untouched = (await db.select().from(notificationChannels))[0]!;
  assert.equal(untouched.smtpHost, "203.0.113.10");
  assert.equal(untouched.secretEnc, before.secretEnc);

  await asUser1(() =>
    saveNotificationChannel(
      id,
      draft({
        kind: "email",
        url: "",
        target: "ops@example.com",
        emailProvider: "smtp",
        smtpHost: "203.0.113.11",
        secrets: { secret: "tok2" },
      }),
    ),
  );
  const moved = (await db.select().from(notificationChannels))[0]!;
  assert.equal(moved.smtpHost, "203.0.113.11");
  assert.notEqual(moved.secretEnc, before.secretEnc);
});

test("the DTO carries no credential in any shape", async () => {
  await asUser1(async () => {
    await saveNotificationChannel(
      null,
      draft({
        kind: "email",
        url: "",
        target: "ops@example.com",
        secrets: { secret: "smtp-pass", secret2: "resend-key" },
      }),
    );
    const json = JSON.stringify(await listNotificationChannels());
    assert.equal(json.includes("smtp-pass"), false);
    assert.equal(json.includes("resend-key"), false);
    assert.equal(/Enc"|"secret"|"secret2"|password/.test(json), false);
  });
});

test("a token reads a webhook URL masked, and saving the mask back keeps it", async () => {
  const hook = "https://hooks.slack.test/services/T000/B000/xyz";
  const saved = await asUser1(() =>
    saveNotificationChannel(null, draft({ kind: "slack", url: hook })),
  );
  assert.equal(saved.url, hook, "the dashboard still reads what it edits");

  await runWithIdentity(
    {
      userId: USER_1,
      teamId: TEAM_A,
      token: {
        id: "tok_agent",
        capabilities: [...ALL_CAPABILITIES],
        scope: null,
        instanceAdmin: false,
      },
    },
    async () => {
      const [got] = await listNotificationChannels();
      assert.equal(
        got.url.includes("xyz"),
        false,
        "the path posts as the team",
      );
      assert.match(got.url, /^https:\/\/hooks\.slack\.test\//);
      const again = await saveNotificationChannel(got.id, {
        ...got,
        name: "Renamed",
      });
      assert.equal(again.url.includes("xyz"), false);
    },
  );
  const [row] = await db.select().from(notificationChannels);
  assert.equal(row.url, hook);
  assert.equal(row.name, "Renamed");
});

test("a URL aimed inside the network is refused before it is stored", async () => {
  await asUser1(async () => {
    await assert.rejects(
      () =>
        saveNotificationChannel(
          null,
          draft({ kind: "webhook", url: "https://127.0.0.1:8080" }),
        ),
      /private or internal/,
    );
  });
  assert.equal((await db.select().from(notificationChannels)).length, 0);
});

test("another team's channel is out of reach, and its row survives", async () => {
  let id = "";
  await asUser1(async () => {
    id = (await saveNotificationChannel(null, draft())).id;
  });
  await runWithIdentity({ userId: USER_2, teamId: TEAM_B }, async () => {
    await assert.rejects(() => deleteNotificationChannel(id), /not found/i);
    assert.deepEqual(await listNotificationChannels(), []);
  });
  assert.equal((await db.select().from(notificationChannels)).length, 1);
});

test("parseChannelInput survives junk, and refuses an unknown kind", () => {
  const parsed = parseChannelInput({
    kind: "webhook",
    alerts: 7,
    smtpPort: "nope",
  });
  assert.deepEqual(parsed.alerts, [], "unknown or absent keys drop out");
  assert.equal(parsed.url, "");
  assert.equal(parsed.smtpPort, 587);
  assert.throws(
    () => parseChannelInput({ kind: "myspace" }),
    /Unknown channel/,
  );
  assert.throws(() => parseChannelInput({ kind: "ntfy" }), /Unknown channel/);
});

test("a channel saved without its switch or alerts is on with the usual ones, and an edit keeps its own", async () => {
  await asUser1(async () => {
    const slack = { kind: "slack", url: "https://slack/hook" };
    const made = await saveNotificationChannel(null, slack);
    assert.equal(made.enabled, true);
    assert.deepEqual(made.alerts, DEFAULT_ALERTS);

    const quiet = { enabled: false, alerts: ["backup_failed"] };
    await saveNotificationChannel(made.id, { ...slack, ...quiet });
    const moved = await saveNotificationChannel(made.id, {
      ...slack,
      url: "https://slack/other",
    });
    assert.equal(moved.enabled, false);
    assert.deepEqual(moved.alerts, ["backup_failed"]);

    const none = await saveNotificationChannel(null, { ...slack, alerts: [] });
    assert.deepEqual(none.alerts, []);
  });
});

test("the upgrade deletes channels of a retired kind, alerts included", async () => {
  await asUser1(async () => {
    await saveNotificationChannel(null, draft());
    await saveNotificationChannel(
      null,
      draft({ kind: "slack", url: "https://hooks.slack.test/x" }),
    );
  });
  await pg.exec(
    `UPDATE notification_channels SET kind = 'lark' WHERE kind = 'discord'`,
  );
  await pg.exec(
    readFileSync(
      new URL(
        "../db/migrations/0293_retire_notification_channels.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const kinds = (await db.select().from(notificationChannels)).map(
    (c) => c.kind,
  );
  assert.deepEqual(kinds, ["slack"]);
  const orphans = await pg.query(
    `SELECT 1 FROM notification_alerts a
       LEFT JOIN notification_channels c ON c.id = a.channel_id
      WHERE c.id IS NULL`,
  );
  assert.equal(orphans.rows.length, 0);
});

test("channelsForAlert resolves without any request identity", async () => {
  await asUser1(() =>
    saveNotificationChannel(null, draft({ alerts: ["deployment_failed"] })),
  );
  const kinds = (await channelsForAlert(TEAM_A, "deployment_failed")).map(
    (c) => c.kind,
  );
  assert.deepEqual(kinds, ["discord"]);
});

test("a channel that is switched off is never dialed", async () => {
  await asUser1(() => saveNotificationChannel(null, draft({ enabled: false })));
  assert.deepEqual(await channelsForAlert(TEAM_A, "deployment_failed"), []);
});

test("a channel that is on but unconfigured is not dialed either", async () => {
  await asUser1(() => saveNotificationChannel(null, draft({ url: "" })));
  assert.deepEqual(await channelsForAlert(TEAM_A, "deployment_failed"), []);
});

test("a channel whose secret no longer opens is not dialed, and its test says why", async () => {
  const id = (
    await asUser1(() =>
      saveNotificationChannel(
        null,
        draft({
          kind: "telegram",
          url: "",
          target: "-100123",
          secrets: { secret: "tok" },
        }),
      ),
    )
  ).id;
  await db.update(notificationChannels).set({ secretEnc: "v1.AAAA.AAAA.AAAA" });
  assert.deepEqual(await channelsForAlert(TEAM_A, "deployment_failed"), []);
  await assert.rejects(
    () => asUser1(() => sendTestNotification(id)),
    /could not be read/,
  );
});

test("a push endpoint takes the same outbound guard as a webhook", async () => {
  await assert.rejects(
    () =>
      asUser1(() =>
        subscribeWebPush({
          endpoint: "https://169.254.169.254/latest/meta-data",
          p256dh: "key",
          auth: "auth",
        }),
      ),
    /private or internal address/,
  );
  assert.equal((await db.select().from(pushSubscriptions)).length, 0);

  await asUser1(() =>
    subscribeWebPush({
      endpoint: "https://fcm.googleapis.example/send/abc",
      p256dh: "key",
      auth: "auth",
    }),
  );
  assert.equal((await db.select().from(pushSubscriptions)).length, 1);
});

test("a team cannot grow an unbounded fan-out", async () => {
  await asUser1(async () => {
    for (let i = 0; i < 25; i++)
      await saveNotificationChannel(
        null,
        draft({ kind: "discord", url: `https://discord/hook${i}` }),
      );
    await assert.rejects(
      () => saveNotificationChannel(null, draft({ kind: "discord" })),
      /Remove one to add another/,
    );
  });
  assert.equal((await db.select().from(notificationChannels)).length, 25);
});

test("a delivery failure names its cause, not just 'fetch failed'", () => {
  const tls = new TypeError("fetch failed", {
    cause: new Error("unable to verify the first certificate"),
  });
  assert.match(deliveryReason(tls), /fetch failed/);
  assert.match(deliveryReason(tls), /verify the first certificate/);

  const refused = Object.assign(
    new Error("connect ECONNREFUSED 10.0.0.1:8443"),
    {
      code: "ECONNREFUSED",
    },
  );
  const wrapped = new TypeError("fetch failed", { cause: refused });
  assert.match(deliveryReason(wrapped), /ECONNREFUSED/);

  assert.equal(
    deliveryReason("not an error"),
    "The channel could not be reached",
  );
});

test("a member can tell whether the team sends phone alerts, and only for its own team", async () => {
  await asUser1(async () => {
    assert.equal(await teamPushChannel(), "none");
    const push = await saveNotificationChannel(
      null,
      draft({ kind: "push", url: "", enabled: false }),
    );
    assert.equal(
      await teamPushChannel(),
      "off",
      "a channel turned off is not on",
    );
    await saveNotificationChannel(
      push.id,
      draft({ kind: "push", url: "", enabled: true }),
    );
    assert.equal(await teamPushChannel(), "on");
  });
  await runWithIdentity({ userId: USER_2, teamId: TEAM_B }, async () => {
    assert.equal(
      await teamPushChannel(),
      "none",
      "team A's channel says nothing about team B",
    );
  });
});
