import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { decryptSecret, encryptSecret } from "../crypto";
import { assertSafeOutboundUrl, publicOnlyHttpsAgent } from "../outbound-url";
import { getDb, type DbTx } from "../db/client";
import { instanceSettings } from "../db/schema/control-plane/instance";
import { pushSubscriptions } from "../db/schema/control-plane/notifications";
import { nowIso } from "../ids";
import { memberHoldsTeamWide, membershipFor } from "../membership";
import { memberHoldsAppCapability } from "../data/node-access";
import type { AlertMessage } from "./channels";
import { userError } from "../i18n/user-error";
import { inLocale, userLocales } from "./text";

const SETTINGS_ID = "default";

const PUSH_TIMEOUT_MS = 5_000;

// A push service refuses more than 4096 bytes, and the encryption adds about 100 of them.
const PAYLOAD_MAX_BYTES = 3_900;
const TITLE_MAX_BYTES = 1_000;

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export async function ensureVapidKeys(): Promise<string> {
  const db = getDb();
  const existing = await db
    .select({ publicKey: instanceSettings.vapidPublicKey })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID))
    .limit(1);
  if (existing[0]?.publicKey) return existing[0].publicKey;

  const webpush = await import("web-push");
  const keys = webpush.generateVAPIDKeys();
  const now = nowIso();
  await db
    .insert(instanceSettings)
    .values({
      id: SETTINGS_ID,
      vapidPublicKey: keys.publicKey,
      vapidPrivateKeyEnc: encryptSecret(keys.privateKey),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: {
        vapidPublicKey: keys.publicKey,
        vapidPrivateKeyEnc: encryptSecret(keys.privateKey),
        updatedAt: now,
      },
      setWhere: isNull(instanceSettings.vapidPublicKey),
    });

  const settled = await db
    .select({ publicKey: instanceSettings.vapidPublicKey })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID))
    .limit(1);
  return settled[0]?.publicKey ?? keys.publicKey;
}

export async function savePushSubscription(
  teamId: string,
  userId: string,
  sub: PushSubscriptionInput,
): Promise<void> {
  const row = {
    teamId,
    userId,
    endpoint: sub.endpoint,
    p256dh: sub.p256dh,
    auth: sub.auth,
    createdAt: nowIso(),
  };
  await getDb()
    .insert(pushSubscriptions)
    .values(row)
    .onConflictDoUpdate({
      target: [
        pushSubscriptions.teamId,
        pushSubscriptions.userId,
        pushSubscriptions.endpoint,
      ],
      set: { p256dh: sub.p256dh, auth: sub.auth },
    });
}

export async function deletePushSubscription(
  teamId: string,
  userId: string,
  endpoint: string,
): Promise<void> {
  await getDb()
    .delete(pushSubscriptions)
    .where(
      and(
        eq(pushSubscriptions.teamId, teamId),
        eq(pushSubscriptions.userId, userId),
        eq(pushSubscriptions.endpoint, endpoint),
      ),
    );
}

// Leaving a team takes its alerts with it: called inside the removal's own transaction.
export async function deleteMemberPushSubscriptions(
  tx: DbTx,
  teamId: string,
  userId: string,
): Promise<void> {
  await tx
    .delete(pushSubscriptions)
    .where(
      and(
        eq(pushSubscriptions.teamId, teamId),
        eq(pushSubscriptions.userId, userId),
      ),
    );
}

// A team alert reaches current members, and one whose role covers part of the team only for an app they reach.
async function receivesTeamAlert(
  userId: string,
  teamId: string,
  appId?: string | null,
): Promise<boolean> {
  if (await memberHoldsTeamWide(userId, teamId, "view")) return true;
  if (!appId || !(await membershipFor(userId, teamId).catch(() => null)))
    return false;
  return memberHoldsAppCapability(userId, teamId, appId, "view").catch(
    () => false,
  );
}

async function teamRecipients<T extends { userId: string }>(
  rows: T[],
  teamId: string,
  appId?: string | null,
): Promise<T[]> {
  const users = [...new Set(rows.map((r) => r.userId))];
  const ok = await Promise.all(
    users.map((u) => receivesTeamAlert(u, teamId, appId)),
  );
  const allowed = new Set(users.filter((_, i) => ok[i]));
  return rows.filter((r) => allowed.has(r.userId));
}

// `max` counts the bytes the text takes inside the JSON.
function cutToBytes(text: string, max: number): string {
  const bytes = (s: string) => Buffer.byteLength(JSON.stringify(s)) - 2;
  if (bytes(text) <= max) return text;
  let out = "";
  let left = max - bytes("…");
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    left -= bytes(segment);
    if (left < 0) break;
    out += segment;
  }
  return `${out}…`;
}

export function pushPayload(
  msg: Pick<AlertMessage, "title" | "body" | "url">,
): string {
  const title = cutToBytes(msg.title, TITLE_MAX_BYTES);
  const json = (body: string) => JSON.stringify({ title, body, url: msg.url });
  return json(
    cutToBytes(msg.body, PAYLOAD_MAX_BYTES - Buffer.byteLength(json(""))),
  );
}

export async function sendWebPushTo(
  teamId: string,
  userId: string | null,
  msg: AlertMessage,
): Promise<void> {
  const db = getDb();
  const rows = await db
    .select()
    .from(pushSubscriptions)
    .where(
      userId
        ? and(
            eq(pushSubscriptions.teamId, teamId),
            eq(pushSubscriptions.userId, userId),
          )
        : eq(pushSubscriptions.teamId, teamId),
    );
  const subs = userId ? rows : await teamRecipients(rows, teamId, msg.appId);
  if (subs.length === 0) {
    if (userId) throw userError("integrations.push.notRegistered");
    return;
  }

  const creds = await db
    .select({
      publicKey: instanceSettings.vapidPublicKey,
      privateKeyEnc: instanceSettings.vapidPrivateKeyEnc,
    })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID))
    .limit(1);
  const publicKey = creds[0]?.publicKey;
  const privateKey = creds[0]?.privateKeyEnc
    ? decryptSecret(creds[0].privateKeyEnc)
    : "";
  if (!publicKey || !privateKey) throw userError("integrations.push.notSetUp");

  const webpush = await import("web-push");
  webpush.setVapidDetails("mailto:alerts@deplo.build", publicKey, privateKey);

  const locales = await userLocales([...new Set(subs.map((s) => s.userId))]);
  const payload = (userId: string) =>
    pushPayload(inLocale(msg, locales.get(userId)!));
  const gone: string[] = [];
  const results = await Promise.allSettled(
    subs.map(async (s) => {
      // Re-validated at the dial: a saved endpoint's host can rebind to an internal address.
      await assertSafeOutboundUrl(s.endpoint, "Push endpoint");
      return webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload(s.userId),
        { timeout: PUSH_TIMEOUT_MS, agent: publicOnlyHttpsAgent },
      );
    }),
  );
  results.forEach((r, i) => {
    if (r.status !== "rejected") return;
    const status = (r.reason as { statusCode?: number } | undefined)
      ?.statusCode;
    if (status === 404 || status === 410) gone.push(subs[i].endpoint);
  });
  if (gone.length > 0)
    await db
      .delete(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.teamId, teamId),
          inArray(pushSubscriptions.endpoint, gone),
        ),
      );

  const firstError = results.find((r) => r.status === "rejected");
  if (
    firstError?.status === "rejected" &&
    results.every((r) => r.status === "rejected")
  ) {
    console.error("[deplo] web push failed:", firstError.reason);
    const status = (firstError.reason as { statusCode?: number } | undefined)
      ?.statusCode;
    throw status
      ? userError("integrations.push.rejected", { status: String(status) })
      : userError("integrations.push.unreachable");
  }
}
