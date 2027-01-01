import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import type { PGlite } from "@electric-sql/pglite";

import { makeTestDb, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import { runWithIdentity } from "../auth/request-context";
import { setStoredPublicBaseUrl } from "../public-url";
import {
  seedIdentity,
  TEAM_A,
  TEAM_B,
  USER_1,
} from "../data/leaf-test-helpers";
import {
  listNotificationChannels,
  saveNotificationChannel,
} from "../data/notifications";
import {
  memberships as membershipsTable,
  membershipCapabilities as membershipCapabilitiesTable,
} from "../db/schema/control-plane/access-control";
import { captureFetch, type FetchCapture } from "./fetch-capture-test-helpers";
import { __resetCooldowns } from "./cooldown";
import {
  __setRetryDelaysForTest,
  dispatchAlertNow,
  dispatchServerAlertNow,
} from "./dispatch";
import { deploMoves } from "../db/schema/control-plane/deplo-move";
import { serverTeams } from "../db/schema/control-plane/servers";
import { seedServerRow } from "../data/infra-test-helpers";
import { invalidateFrozen } from "../data/deplo-move/freeze";
import type {
  AlertKey,
  NotificationChannel,
  NotificationChannelInput,
} from "../types/notification";
import { eq } from "drizzle-orm";
import { users } from "../db/schema/control-plane/identity";
import { localized } from "./text";

let db: TestDb;
let pg: PGlite;
let capture: FetchCapture | null = null;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
  __setRetryDelaysForTest([0, 0]);
});

after(async () => {
  __resetTestDb();
  await pg.close();
  setStoredPublicBaseUrl(null);
  __setRetryDelaysForTest([1_000, 5_000]);
});

beforeEach(async () => {
  await pg.exec(
    `truncate table notification_alerts, notification_channels, users, teams restart identity cascade;`,
  );
  await seedIdentity(db);
  __resetCooldowns();
  setStoredPublicBaseUrl("https://deplo.acme.com");
});

afterEach(() => {
  capture?.restore();
  capture = null;
});

async function seedChannels(alerts: AlertKey[]): Promise<void> {
  const kinds: [NotificationChannel, Partial<Record<string, unknown>>][] = [
    ["discord", { url: "https://discord/hook" }],
    ["slack", { url: "https://slack/hook" }],
    ["webhook", { url: "https://ops/hook" }],
    ["msteams", { url: "https://msteams/hook" }],
  ];
  await asUser1(async () => {
    for (const [kind, config] of kinds)
      await saveNotificationChannel(null, {
        kind,
        name: "",
        enabled: true,
        url: "",
        target: "",
        emailFrom: "",
        emailProvider: "resend",
        smtpHost: "",
        smtpPort: 587,
        smtpUser: "",
        alerts,
        ...config,
      });
  });
}

const asUser1 = <T>(fn: () => Promise<T>): Promise<T> =>
  runWithIdentity({ userId: USER_1, teamId: TEAM_A }, fn);

test("one alert reaches every enabled channel, in each one's own shape", async () => {
  await seedChannels(["deployment_failed"]);
  capture = captureFetch();

  await dispatchAlertNow({
    teamId: TEAM_A,
    key: "deployment_failed",
    title: "api failed to deploy",
    body: "The build log has the error that stopped it.",
    path: "/apps/api",
  });

  assert.equal(capture.calls.length, 4);
  const by = (host: string) =>
    capture!.calls.find((c) => c.url.includes(host))!;
  const link = "https://deplo.acme.com/alpha/apps/api";
  const body = "The build log has the error that stopped it.";

  const { timestamp, ...embed } = (
    by("discord").body as { embeds: Record<string, unknown>[] }
  ).embeds[0];
  assert.equal(typeof timestamp, "string");
  assert.deepEqual(embed, {
    author: { name: "Deplo · Deployments" },
    title: "api failed to deploy",
    url: link,
    description: body,
    color: 0xff5c5c,
    fields: [{ name: "Event", value: "Deployment failed", inline: true }],
  });
  assert.equal((by("discord").body as { username: string }).username, "Deplo");
  assert.deepEqual(by("slack").body, {
    username: "Deplo",
    text: `*api failed to deploy*\n${body}\n${link}`,
  });
  assert.deepEqual(by("msteams").body, {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body: [
            {
              type: "RichTextBlock",
              inlines: [
                {
                  type: "TextRun",
                  text: "api failed to deploy",
                  size: "Medium",
                  weight: "Bolder",
                },
              ],
            },
            {
              type: "RichTextBlock",
              inlines: [{ type: "TextRun", text: body }],
            },
          ],
          actions: [
            { type: "Action.OpenUrl", title: "Open in Deplo", url: link },
          ],
        },
      },
    ],
  });
  const generic = by("ops").body as Record<string, unknown>;
  assert.equal(generic.event, "deployment_failed");
  assert.equal(generic.title, "api failed to deploy");
  assert.equal(generic.url, link);
  assert.equal(typeof generic.ts, "string");

  for (const call of capture.calls) assert.equal(call.method, "POST");
});

test("a channel only gets the alerts IT subscribed to", async () => {
  await seedChannels(["deployment_failed"]);
  await asUser1(() =>
    saveNotificationChannel(null, {
      kind: "slack",
      name: "Backups room",
      enabled: true,
      url: "https://slack/backups",
      target: "",
      emailFrom: "",
      emailProvider: "resend",
      smtpHost: "",
      smtpPort: 587,
      smtpUser: "",
      alerts: ["backup_failed"],
    }),
  );
  capture = captureFetch();
  await dispatchAlertNow({
    teamId: TEAM_A,
    key: "backup_failed",
    title: "Backup of db failed",
    body: "y",
  });
  assert.equal(capture.calls.length, 1, "only the room that asked for it");
  assert.equal(capture.calls[0].url, "https://slack/backups");
});

test("an alert the team did not subscribe to sends nothing", async () => {
  await seedChannels(["backup_failed"]);
  capture = captureFetch();
  await dispatchAlertNow({
    teamId: TEAM_A,
    key: "deployment_failed",
    title: "x",
    body: "y",
  });
  assert.equal(capture.calls.length, 0);
});

test("a channel that is switched off is never dialed", async () => {
  await seedChannels(["deployment_failed"]);
  await asUser1(async () => {
    for (const c of await listNotificationChannels())
      if (c.kind === "slack" || c.kind === "webhook")
        await saveNotificationChannel(c.id, { ...c, enabled: false });
  });
  capture = captureFetch();
  await dispatchAlertNow({
    teamId: TEAM_A,
    key: "deployment_failed",
    title: "x",
    body: "y",
  });
  assert.equal(capture.calls.length, 2);
  assert.equal(
    capture.calls.some((c) => c.url.includes("slack")),
    false,
  );
  assert.equal(
    capture.calls.some((c) => c.url.includes("ops")),
    false,
  );
});

test("a channel enabled but not configured is not dialed either", async () => {
  await seedChannels(["deployment_failed"]);
  await asUser1(async () => {
    for (const c of await listNotificationChannels())
      if (c.kind === "webhook")
        await saveNotificationChannel(c.id, { ...c, url: "" });
  });
  capture = captureFetch();
  await dispatchAlertNow({
    teamId: TEAM_A,
    key: "deployment_failed",
    title: "x",
    body: "y",
  });
  assert.equal(
    capture.calls.some((c) => c.url.includes("ops")),
    false,
  );
});

test("one dead channel does not silence the others, and nothing throws", async () => {
  await seedChannels(["deployment_failed"]);
  capture = captureFetch((url) =>
    url.includes("discord")
      ? new Response("nope", { status: 500 })
      : new Response("{}", { status: 200 }),
  );
  await dispatchAlertNow({
    teamId: TEAM_A,
    key: "deployment_failed",
    title: "x",
    body: "y",
  });
  assert.equal(capture.calls.length, 6, "the dead one is tried three times");
});

test("a send that fails once is tried again, and reaches the channel once", async () => {
  await seedChannels(["deployment_failed"]);
  let down = true;
  capture = captureFetch((url) => {
    if (!url.includes("discord") || !down)
      return new Response("{}", { status: 200 });
    down = false;
    return new Response("busy", { status: 503 });
  });
  await dispatchAlertNow({
    teamId: TEAM_A,
    key: "deployment_failed",
    title: "x",
    body: "y",
  });
  assert.equal(
    capture.calls.filter((c) => c.url.includes("discord")).length,
    2,
  );
  assert.equal(capture.calls.length, 5);
});

test("an alert that reached nobody is sent at a later report, one that reached somebody is not", async (t) => {
  await seedChannels(["server_offline"]);
  const offline = {
    teamId: TEAM_A,
    key: "server_offline" as const,
    title: "eu-main-1 is offline",
    body: "It stopped answering.",
    dedupe: { id: "server:srv_1", state: "offline" },
  };
  let up: (url: string) => boolean = () => false;
  capture = captureFetch(
    (url) => new Response("{}", { status: up(url) ? 200 : 503 }),
  );
  let now = Date.now();
  t.mock.method(Date, "now", () => now);

  await dispatchAlertNow(offline);
  assert.equal(capture.calls.length, 12);
  await dispatchAlertNow(offline);
  assert.equal(capture.calls.length, 12, "not on every tick");

  now += 5 * 60_000;
  up = (url) => url.includes("slack");
  await dispatchAlertNow(offline);
  assert.equal(capture.calls.length, 22);
  now += 5 * 60_000;
  await dispatchAlertNow(offline);
  assert.equal(capture.calls.length, 22, "Slack has it already");
});

test("with no panel address, a path never leaks as a bare string", async () => {
  setStoredPublicBaseUrl(null);
  const before = process.env.DEPLO_PUBLIC_URL;
  delete process.env.DEPLO_PUBLIC_URL;
  try {
    await seedChannels(["deployment_failed"]);
    capture = captureFetch();
    await dispatchAlertNow({
      teamId: TEAM_A,
      key: "deployment_failed",
      title: "x",
      body: "y",
      path: "/apps/api",
    });
    const generic = capture.calls.find((c) => c.url.includes("ops"))!
      .body as Record<string, unknown>;
    assert.equal(generic.url, null);
    const discord = capture.calls.find((c) => c.url.includes("discord"))!
      .body as { embeds: { url?: string }[] };
    assert.equal(JSON.stringify(discord).includes("/apps/api"), false);
    assert.equal(discord.embeds[0].url, undefined);
  } finally {
    if (before !== undefined) process.env.DEPLO_PUBLIC_URL = before;
  }
});

test("an alert for one team never reads another team's endpoints", async () => {
  await seedChannels(["deployment_failed"]);
  capture = captureFetch();
  await dispatchAlertNow({
    teamId: TEAM_B,
    key: "deployment_failed",
    title: "x",
    body: "y",
  });
  assert.equal(capture.calls.length, 0);
});

test("a repeated condition is deduped, and the state change gets through", async () => {
  await seedChannels(["server_offline"]);
  capture = captureFetch();
  const offline = {
    teamId: TEAM_A,
    key: "server_offline" as const,
    title: "eu-main-1 is offline",
    body: "It stopped answering.",
    dedupe: { id: "server:srv_1", state: "offline" },
  };
  await dispatchAlertNow(offline);
  await dispatchAlertNow(offline);
  assert.equal(capture.calls.length, 4, "the second observation is suppressed");

  await dispatchAlertNow({
    ...offline,
    title: "eu-main-1 is back online",
    dedupe: { id: "server:srv_1", state: "online" },
  });
  assert.equal(capture.calls.length, 8, "the recovery edge is not suppressed");
});

test("the link names the team the alert is about", async () => {
  const id = `mem_${USER_1}_${TEAM_B}`;
  await db.insert(membershipsTable).values({
    id,
    userId: USER_1,
    teamId: TEAM_B,
    role: "owner",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await db.insert(membershipCapabilitiesTable).values(
    ["view", "manage_notifications"].map((capability) => ({
      membershipId: id,
      capability,
    })),
  );
  await runWithIdentity({ userId: USER_1, teamId: TEAM_B }, () =>
    saveNotificationChannel(null, {
      kind: "webhook",
      name: "",
      enabled: true,
      url: "https://ops/beta",
      target: "",
      emailFrom: "",
      emailProvider: "resend",
      smtpHost: "",
      smtpPort: 587,
      smtpUser: "",
      alerts: ["deployment_failed"],
    }),
  );
  capture = captureFetch();

  await dispatchAlertNow({
    teamId: TEAM_B,
    key: "deployment_failed",
    title: "shop failed to deploy",
    body: "The build log has the error that stopped it.",
    path: "/apps/shop",
  });

  assert.equal(capture.calls.length, 1);
  assert.equal(
    (capture.calls[0].body as { url: string }).url,
    "https://deplo.acme.com/beta/apps/shop",
  );
});

test("a Deplo frozen while a copy lands in it sends no server alert, and one that thawed does", async () => {
  await seedChannels(["server_offline"]);
  await seedServerRow(db, { id: "srv_moving", name: "eu-main-1" });
  await db
    .insert(serverTeams)
    .values({ serverId: "srv_moving", teamId: TEAM_A });
  const offline = {
    key: "server_offline" as const,
    title: "eu-main-1 is offline",
    body: "It stopped answering.",
    dedupe: { id: "server:srv_moving", state: "offline" },
  };
  await db.insert(deploMoves).values({
    id: "dmv_frozen",
    side: "target",
    state: "copying",
    peerUrl: "https://old.example",
    startedBy: "Ada",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  invalidateFrozen();
  try {
    capture = captureFetch();
    await dispatchServerAlertNow("srv_moving", offline);
    assert.equal(
      capture.calls.length,
      0,
      "a copy landing here is not an outage",
    );
  } finally {
    await db.delete(deploMoves);
    invalidateFrozen();
  }
  await dispatchServerAlertNow("srv_moving", offline);
  assert.equal(
    capture.calls.length,
    4,
    "the silence did not use up the dedupe",
  );
});

test("a person reads an alert in their own language, a team channel in the instance's", async () => {
  await db.update(users).set({ locale: "it" }).where(eq(users.id, USER_1));
  const channel: Omit<NotificationChannelInput, "kind"> = {
    name: "",
    enabled: true,
    url: "",
    target: "",
    emailFrom: "",
    emailProvider: "resend",
    smtpHost: "",
    smtpPort: 587,
    smtpUser: "",
    alerts: ["database_ready"],
  };
  await asUser1(async () => {
    await saveNotificationChannel(null, {
      ...channel,
      kind: "email",
      target: "user_1@example.io",
      secrets: { secret2: "re_test" },
    });
    await saveNotificationChannel(null, {
      ...channel,
      kind: "slack",
      url: "https://slack/hook",
    });
  });
  capture = captureFetch();
  await dispatchAlertNow({
    teamId: TEAM_A,
    key: "database_ready",
    ...localized((t) => ({
      title: t("databases.ready.title", { name: "orders" }),
      body: t("databases.ready.body"),
    })),
  });
  const email = capture.calls.find((c) => c.url.includes("resend"))!.body;
  assert.equal(
    (email as { subject: string }).subject,
    "Database orders pronto",
  );
  assert.deepEqual(capture.calls.find((c) => c.url.includes("slack"))!.body, {
    username: "Deplo",
    text: "*Database orders is ready*\nThe database finished setting up and is accepting connections.",
  });
});
