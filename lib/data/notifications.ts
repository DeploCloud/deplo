import "server-only";

import { and, asc, count, eq, inArray, ne } from "drizzle-orm";
import type { InferSelectModel } from "drizzle-orm";

import { ALERT_META, DEFAULT_ALERTS } from "../alerts";
import { assertUser } from "../auth/current-user";
import { encryptSecret, tryDecryptSecret } from "../crypto";
import { getDb } from "../db/client";
import {
  notificationAlerts,
  notificationChannels,
  pushSubscriptions,
} from "../db/schema/control-plane/notifications";
import { newId, nowIso } from "../ids";
import {
  requireActiveTeamId,
  requireCapability,
  requirePersonCapability,
  requireTeamWide,
} from "../membership";
import {
  CHANNEL_TIMEOUT_MS,
  sendToChannel,
  type AlertChannel,
} from "../notify/channels";
import { localized } from "../notify/text";
import {
  deletePushSubscription,
  ensureVapidKeys,
  savePushSubscription,
  type PushSubscriptionInput,
} from "../notify/web-push";
import { assertSafeOutboundHost, assertSafeOutboundUrl } from "../outbound-url";
import { rateLimit } from "../security";
import { recordActivity } from "./activity";
import { activityText } from "../i18n/activity-text";
import { actorName } from "./members/activity-actor";
import { ALL_ALERTS, ALL_CHANNELS } from "../types/notification";
import type {
  AlertKey,
  EmailProvider,
  NotificationChannel,
  NotificationChannelInput,
  NotificationChannelInstance,
} from "../types/notification";
import {
  currentIdentity,
  requirePersonalSession,
} from "../auth/request-context";
import { UserError, userError } from "../i18n/user-error";

type ChannelRow = InferSelectModel<typeof notificationChannels>;

async function channelRow(
  teamId: string,
  id: string,
): Promise<ChannelRow | null> {
  const rows = await getDb()
    .select()
    .from(notificationChannels)
    .where(
      and(
        eq(notificationChannels.id, id),
        eq(notificationChannels.teamId, teamId),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

async function alertsForChannels(
  ids: string[],
): Promise<Map<string, AlertKey[]>> {
  const out = new Map<string, AlertKey[]>();
  if (ids.length === 0) return out;
  const rows = await getDb()
    .select({
      channelId: notificationAlerts.channelId,
      alertKey: notificationAlerts.alertKey,
      enabled: notificationAlerts.enabled,
    })
    .from(notificationAlerts)
    .where(inArray(notificationAlerts.channelId, ids));
  const decided = new Map(
    rows.map((r) => [`${r.channelId}:${r.alertKey}`, r.enabled]),
  );
  for (const id of ids)
    out.set(
      id,
      ALL_ALERTS.filter(
        (a) => decided.get(`${id}:${a}`) ?? ALERT_META[a].defaultOn,
      ),
    );
  return out;
}

// These kinds post with nothing but the URL, so the URL is the room's credential.
const URL_IS_CREDENTIAL = new Set<string>([
  "discord",
  "slack",
  "webhook",
  "msteams",
]);

function maskUrl(url: string): string {
  const mask = "•".repeat(12);
  try {
    return `${new URL(url).origin}/${mask}`;
  } catch {
    return mask;
  }
}

function rowToInstance(
  row: ChannelRow,
  alerts: AlertKey[],
): NotificationChannelInstance {
  // A bearer token (an AI agent above all) or an extension sees which service, never the path that posts into the room.
  const id = currentIdentity();
  const masked =
    Boolean(id?.token || id?.extension) && URL_IS_CREDENTIAL.has(row.kind);
  return {
    id: row.id,
    kind: row.kind as NotificationChannel,
    name: row.name,
    enabled: row.enabled,
    url: masked && row.url ? maskUrl(row.url) : row.url,
    target: row.target,
    emailFrom: row.emailFrom,
    emailProvider: (row.emailProvider === "smtp"
      ? "smtp"
      : "resend") as EmailProvider,
    smtpHost: row.smtpHost,
    smtpPort: row.smtpPort,
    smtpUser: row.smtpUser,
    secretSet: row.secretEnc !== "",
    secret2Set: row.secret2Enc !== "",
    alerts,
  };
}

export async function listNotificationChannels(): Promise<
  NotificationChannelInstance[]
> {
  await requireTeamWide("notification channels");
  const { teamId } = await requireCapability("manage_notifications");
  const rows = await getDb()
    .select()
    .from(notificationChannels)
    .where(eq(notificationChannels.teamId, teamId))
    .orderBy(asc(notificationChannels.createdAt));
  const alerts = await alertsForChannels(rows.map((r) => r.id));
  return rows.map((r) =>
    rowToInstance(r, alerts.get(r.id) ?? [...DEFAULT_ALERTS]),
  );
}

const bool = (v: unknown): boolean => v === true;
const MAX_FIELD = 512;
const str = (v: unknown): string =>
  typeof v === "string" ? v.trim().slice(0, MAX_FIELD) : "";
const port = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number.parseInt(String(v ?? ""), 10);
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : 587;
};

/** `was` is what an input that leaves out `enabled` or `alerts` keeps: a new channel is on, with the usual alerts. */
export function parseChannelInput(
  raw: unknown,
  was: Pick<NotificationChannelInput, "enabled" | "alerts"> = {
    enabled: true,
    alerts: DEFAULT_ALERTS,
  },
): NotificationChannelInput {
  const i = (raw ?? {}) as Partial<NotificationChannelInput>;
  const kind = str(i.kind) as NotificationChannel;
  if (!ALL_CHANNELS.includes(kind))
    throw userError("integrations.notifications.unknownKind");
  const alerts: unknown = i.alerts ?? was.alerts;
  const wanted = new Set(Array.isArray(alerts) ? (alerts as unknown[]) : []);
  const secrets = (i.secrets ?? {}) as NonNullable<
    NotificationChannelInput["secrets"]
  >;
  return {
    kind,
    name: str(i.name),
    enabled: bool(i.enabled ?? was.enabled),
    url: str(i.url),
    target: str(i.target),
    emailFrom: str(i.emailFrom),
    emailProvider: i.emailProvider === "smtp" ? "smtp" : "resend",
    smtpHost: str(i.smtpHost),
    smtpPort: port(i.smtpPort),
    smtpUser: str(i.smtpUser),
    alerts: ALL_ALERTS.filter((a) => wanted.has(a)),
    secrets: { secret: str(secrets.secret), secret2: str(secrets.secret2) },
  };
}

const URL_LABEL: Partial<Record<NotificationChannel, string>> = {
  discord: "Discord webhook URL",
  slack: "Slack webhook URL",
  webhook: "Webhook URL",
  msteams: "Microsoft Teams webhook URL",
};

export async function saveNotificationChannel(
  id: string | null,
  raw: unknown,
): Promise<NotificationChannelInstance> {
  const teamId = (await requireCapability("manage_notifications")).teamId;
  const prev = id ? await channelRow(teamId, id) : null;
  if (id && !prev) throw userError("integrations.notifications.notFound");
  const next = parseChannelInput(
    raw,
    prev
      ? {
          enabled: prev.enabled,
          alerts: (await alertsForChannels([prev.id])).get(prev.id)!,
        }
      : undefined,
  );
  // A token read the URL masked; sending the mask back unchanged keeps the stored one.
  if (prev?.url && next.url === maskUrl(prev.url)) next.url = prev.url;

  const label = URL_LABEL[next.kind];
  if (label && next.url) await assertSafeOutboundUrl(next.url, label);
  if (next.kind === "email" && next.emailProvider === "smtp" && next.smtpHost)
    await assertSafeOutboundHost(next.smtpHost, "SMTP host");

  if (!prev) await assertRoomForOneMore(teamId);

  if (
    prev &&
    prev.secretEnc &&
    !next.secrets?.secret &&
    (next.url !== prev.url || next.smtpHost !== prev.smtpHost)
  )
    throw userError("integrations.notifications.secretAgain");
  const keep = (fresh: string | undefined, stored: string | undefined) =>
    fresh ? encryptSecret(fresh) : (stored ?? "");

  const row: ChannelRow = {
    id: prev?.id ?? newId("chan"),
    teamId,
    kind: prev?.kind ?? next.kind,
    name: next.name,
    enabled: next.enabled,
    url: next.url,
    target: next.target,
    secretEnc: keep(next.secrets?.secret, prev?.secretEnc),
    secret2Enc: keep(next.secrets?.secret2, prev?.secret2Enc),
    emailFrom: next.emailFrom,
    emailProvider: next.emailProvider,
    smtpHost: next.smtpHost,
    smtpPort: next.smtpPort,
    smtpUser: next.smtpUser,
    createdAt: prev?.createdAt ?? nowIso(),
  };

  await getDb().transaction(async (tx) => {
    await tx
      .insert(notificationChannels)
      .values(row)
      .onConflictDoUpdate({ target: notificationChannels.id, set: row });
    await tx
      .delete(notificationAlerts)
      .where(eq(notificationAlerts.channelId, row.id));
    await tx.insert(notificationAlerts).values(
      ALL_ALERTS.map((a) => ({
        channelId: row.id,
        alertKey: a,
        enabled: next.alerts.includes(a),
      })),
    );
  });

  await recordActivity(
    "integration",
    activityText(prev ? "notifications.updated" : "notifications.created", {
      name: row.name || row.kind,
    }),
    await actorName(),
    null,
    teamId,
  );
  return rowToInstance(row, [...next.alerts]);
}

const MAX_CHANNELS_PER_TEAM = 25;

async function assertRoomForOneMore(teamId: string): Promise<void> {
  const [row] = await getDb()
    .select({ n: count() })
    .from(notificationChannels)
    .where(eq(notificationChannels.teamId, teamId));
  if (Number(row?.n ?? 0) >= MAX_CHANNELS_PER_TEAM)
    throw userError("integrations.notifications.tooMany", {
      max: MAX_CHANNELS_PER_TEAM,
    });
}

export async function deleteNotificationChannel(id: string): Promise<void> {
  const teamId = (await requireCapability("manage_notifications")).teamId;
  const gone = await getDb()
    .delete(notificationChannels)
    .where(
      and(
        eq(notificationChannels.id, id),
        eq(notificationChannels.teamId, teamId),
      ),
    )
    .returning({
      id: notificationChannels.id,
      name: notificationChannels.name,
      kind: notificationChannels.kind,
    });
  if (gone.length === 0) throw userError("integrations.notifications.notFound");
  await recordActivity(
    "integration",
    activityText("notifications.deleted", {
      name: gone[0]!.name || gone[0]!.kind,
    }),
    await actorName(),
    null,
    teamId,
  );
}

function channelFor(
  row: ChannelRow,
  userId?: string,
): AlertChannel | UserError {
  const kind = row.kind as NotificationChannel;
  switch (kind) {
    case "discord":
      return row.url
        ? { kind: "discord", webhookUrl: row.url }
        : userError("integrations.notifications.missing.discord");
    case "slack":
      return row.url
        ? { kind: "slack", webhookUrl: row.url }
        : userError("integrations.notifications.missing.slack");
    case "webhook":
      return row.url
        ? { kind: "webhook", url: row.url }
        : userError("integrations.notifications.missing.webhook");
    case "msteams":
      return row.url
        ? { kind: "msteams", webhookUrl: row.url }
        : userError("integrations.notifications.missing.msteams");
    case "telegram": {
      if (!row.target || !row.secretEnc)
        return userError("integrations.notifications.missing.telegram");
      const botToken = openSecret(row.secretEnc);
      return botToken instanceof UserError
        ? botToken
        : { kind: "telegram", botToken, chatId: row.target };
    }
    case "email":
      return emailChannelFor(row);
    case "push":
      return { kind: "push", teamId: row.teamId, userId };
    default: {
      const unreachable: never = kind;
      return userError("integrations.notifications.unknownKindNamed", {
        kind: String(unreachable),
      });
    }
  }
}

function openSecret(enc: string): string | UserError {
  const res = tryDecryptSecret(enc);
  return res.ok
    ? res.value
    : userError("integrations.notifications.secretUnreadable");
}

function emailChannelFor(row: ChannelRow): AlertChannel | UserError {
  if (!row.target) return userError("integrations.notifications.missing.email");
  const from = row.emailFrom || row.target;
  if (row.emailProvider === "resend") {
    if (!row.secret2Enc)
      return userError("integrations.notifications.missing.resend");
    const apiKey = openSecret(row.secret2Enc);
    if (apiKey instanceof UserError) return apiKey;
    return {
      kind: "email",
      to: row.target,
      config: { provider: "resend", apiKey, from },
    };
  }
  if (!row.smtpHost)
    return userError("integrations.notifications.missing.smtp");
  const password = row.secretEnc ? openSecret(row.secretEnc) : "";
  if (password instanceof UserError) return password;
  return {
    kind: "email",
    to: row.target,
    config: {
      provider: "smtp",
      host: row.smtpHost,
      port: row.smtpPort,
      user: row.smtpUser,
      password,
      from,
    },
  };
}

export async function channelsForAlert(
  teamId: string,
  key: AlertKey,
): Promise<AlertChannel[]> {
  const rows = await getDb()
    .select()
    .from(notificationChannels)
    .where(
      and(
        eq(notificationChannels.teamId, teamId),
        eq(notificationChannels.enabled, true),
      ),
    );
  if (rows.length === 0) return [];
  const decided = new Map(
    (
      await getDb()
        .select({
          channelId: notificationAlerts.channelId,
          enabled: notificationAlerts.enabled,
        })
        .from(notificationAlerts)
        .where(
          and(
            inArray(
              notificationAlerts.channelId,
              rows.map((r) => r.id),
            ),
            eq(notificationAlerts.alertKey, key),
          ),
        )
    ).map((r) => [r.channelId, r.enabled] as const),
  );
  const fallback = ALERT_META[key].defaultOn;
  return rows
    .filter((r) => decided.get(r.id) ?? fallback)
    .map((r) => channelFor(r))
    .filter((c): c is AlertChannel => !(c instanceof UserError));
}

export async function sendTestNotification(channelId: string): Promise<void> {
  const { teamId, userId } = await requirePersonCapability(
    "manage_notifications",
  );
  if (
    !(await rateLimit(`notify-test:${userId}`, { limit: 10, windowMs: 60_000 }))
      .ok
  )
    throw userError("integrations.notifications.testLimited");
  const row = await channelRow(teamId, channelId);
  if (!row) throw userError("integrations.notifications.notFound");
  const target = channelFor(row, userId);
  if (target instanceof UserError) throw target;
  try {
    await sendToChannel(
      target,
      {
        key: "deployment_succeeded",
        ...localized((t) => ({
          title: t("channel.test.title"),
          body: t("channel.test.body"),
        })),
        url: null,
        ts: new Date().toISOString(),
      },
      AbortSignal.timeout(CHANNEL_TIMEOUT_MS),
    );
  } catch (e) {
    throw e instanceof UserError ? e : new Error(deliveryReason(e));
  }
}

export function deliveryReason(e: unknown): string {
  const seen: string[] = [];
  let cur: unknown = e;
  for (let depth = 0; depth < 5 && cur instanceof Error; depth++) {
    const code = (cur as NodeJS.ErrnoException).code;
    for (const part of [cur.message, code])
      if (part && !seen.includes(part)) seen.push(part);
    cur = (cur as { cause?: unknown }).cause;
  }
  return (
    seen.join(" - ") ||
    userError("integrations.notifications.unreachable").message
  );
}

// Any member may know whether the team sends phone alerts; the channel itself stays behind manage_notifications.
export async function teamPushChannel(): Promise<"on" | "off" | "none"> {
  const teamId = await requireActiveTeamId();
  const rows = await getDb()
    .select({ enabled: notificationChannels.enabled })
    .from(notificationChannels)
    .where(
      and(
        eq(notificationChannels.teamId, teamId),
        eq(notificationChannels.kind, "push"),
      ),
    );
  if (rows.length === 0) return "none";
  return rows.some((r) => r.enabled) ? "on" : "off";
}

export async function getWebPushPublicKey(): Promise<string> {
  await assertUser();
  return ensureVapidKeys();
}

export async function subscribeWebPush(
  sub: PushSubscriptionInput,
): Promise<void> {
  requirePersonalSession("push notifications");
  const user = await assertUser();
  const teamId = await requireActiveTeamId();
  if (!sub.endpoint || !sub.p256dh || !sub.auth)
    throw userError("integrations.push.badSubscription");
  await assertSafeOutboundUrl(sub.endpoint, "Push endpoint");
  await assertRoomForOneMoreDevice(teamId, user.id, sub.endpoint);
  await savePushSubscription(teamId, user.id, sub);
}

const MAX_DEVICES_PER_USER = 10;

async function assertRoomForOneMoreDevice(
  teamId: string,
  userId: string,
  endpoint: string,
): Promise<void> {
  const [row] = await getDb()
    .select({ n: count() })
    .from(pushSubscriptions)
    .where(
      and(
        eq(pushSubscriptions.teamId, teamId),
        eq(pushSubscriptions.userId, userId),
        ne(pushSubscriptions.endpoint, endpoint),
      ),
    );
  if (Number(row?.n ?? 0) >= MAX_DEVICES_PER_USER)
    throw userError("integrations.push.tooManyDevices", {
      max: MAX_DEVICES_PER_USER,
    });
}

export async function unsubscribeWebPush(endpoint: string): Promise<void> {
  requirePersonalSession("push notifications");
  const user = await assertUser();
  const teamId = await requireActiveTeamId();
  await deletePushSubscription(teamId, user.id, endpoint);
}
