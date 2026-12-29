import "server-only";

import { cache } from "@/lib/request-cache";
import { and, eq, sql } from "drizzle-orm";

import { assertUser } from "../../auth/current-user";
import { authHeaders } from "../../auth/session-cookies";
import { isPasskeyNotVerified, requireAuth } from "../../auth/better-auth";
import { requirePersonalSession } from "../../auth/request-context";
import { getDb } from "../../db/client";
import { memberships, passkey as passkeyTable } from "../../db/schema";
import { twoFactorMandateForCurrentUser } from "../../membership";
import { passkeyRelyingParty } from "../../public-url";
import { userError } from "../../i18n/user-error";
import { recordActivity } from "../activity";
import { stepUpExistingFactor, stepUpPassword } from "./two-factor";
import { activityText, type ActivityText } from "../../i18n/activity-text";

const MAX_PASSKEYS = 20;

export type PasskeyKind = "synced" | "device" | "securityKey";

function passkeyKind(
  transports: string | null,
  backedUp: boolean,
): PasskeyKind {
  const t = (transports ?? "").toLowerCase();
  const roaming = ["usb", "nfc", "ble"].some((x) => t.includes(x));
  if (roaming && !t.includes("internal")) return "securityKey";
  return backedUp ? "synced" : "device";
}

export interface PasskeyDTO {
  id: string;
  name: string;
  createdAt: string | null;
  usableHere: boolean;
  kind: PasskeyKind;
}

export const listMyPasskeys = cache(async (): Promise<PasskeyDTO[]> => {
  requirePersonalSession("your passkeys");
  const user = await assertUser();
  const rpId = passkeyRelyingParty()?.rpId ?? null;
  const rows = await getDb()
    .select({
      id: passkeyTable.id,
      name: passkeyTable.name,
      createdAt: passkeyTable.createdAt,
      rpId: passkeyTable.rpId,
      transports: passkeyTable.transports,
      backedUp: passkeyTable.backedUp,
    })
    .from(passkeyTable)
    .where(eq(passkeyTable.userId, user.id))
    .orderBy(sql`${passkeyTable.createdAt} desc nulls last`);
  return rows.map((r) => ({
    id: r.id,
    name: r.name?.trim() || "Passkey",
    createdAt: r.createdAt ? r.createdAt.toISOString() : null,
    usableHere: rpId !== null && r.rpId === rpId,
    kind: passkeyKind(r.transports, r.backedUp),
  }));
});

export async function startPasskeyRegistration(
  password: string,
  code?: string | null,
): Promise<unknown> {
  requirePersonalSession("your passkeys");
  if (!passkeyRelyingParty()) throw userError("auth.passkeys.needHttps");
  const user = await stepUpPassword(password);
  if ((await countMyPasskeys(user.id)) >= MAX_PASSKEYS)
    throw userError("auth.passkeys.limit", { max: MAX_PASSKEYS });
  await stepUpExistingFactor(user, code);
  return requireAuth().api.generatePasskeyRegistrationOptions({
    query: {},
    headers: await authHeaders(),
  });
}

export async function finishPasskeyRegistration(input: {
  response: unknown;
  name: string;
}): Promise<PasskeyDTO> {
  requirePersonalSession("your passkeys");
  const user = await assertUser();
  const rpId = passkeyRelyingParty()?.rpId ?? null;
  const name = input.name.trim().slice(0, 64) || "Passkey";
  const row = await requireAuth()
    .api.verifyPasskeyRegistration({
      body: { response: input.response, name },
      headers: await authHeaders(),
    })
    .catch((e: unknown) => {
      throw isPasskeyNotVerified(e)
        ? userError("auth.signIn.passkeyNotVerified")
        : e;
    });
  if (rpId)
    await getDb()
      .update(passkeyTable)
      .set({ rpId })
      .where(
        and(eq(passkeyTable.id, row.id), eq(passkeyTable.userId, user.id)),
      );
  await announce(
    user.id,
    user.username,
    activityText("members.passkeyAdded", { name }),
  );
  return {
    id: row.id,
    name,
    createdAt:
      row.createdAt instanceof Date ? row.createdAt.toISOString() : null,
    usableHere: rpId !== null,
    kind: passkeyKind(row.transports ?? null, row.backedUp),
  };
}

export async function renamePasskey(input: {
  id: string;
  name: string;
}): Promise<void> {
  requirePersonalSession("your passkeys");
  const user = await assertUser();
  const name = input.name.trim().slice(0, 64);
  if (!name) throw userError("auth.passkeys.nameRequired");
  const updated = await getDb()
    .update(passkeyTable)
    .set({ name })
    .where(and(eq(passkeyTable.id, input.id), eq(passkeyTable.userId, user.id)))
    .returning({ id: passkeyTable.id });
  if (updated.length === 0) throw userError("auth.passkeys.gone");
}

export async function deletePasskey(input: {
  id: string;
  password: string;
}): Promise<void> {
  requirePersonalSession("your passkeys");
  const user = await stepUpPassword(input.password);
  const mandate = user.twoFactorEnabled
    ? null
    : await twoFactorMandateForCurrentUser();
  const rpId = passkeyRelyingParty()?.rpId ?? null;

  const name = await getDb().transaction(async (tx) => {
    const mine = await tx
      .select({
        id: passkeyTable.id,
        name: passkeyTable.name,
        rpId: passkeyTable.rpId,
      })
      .from(passkeyTable)
      .where(eq(passkeyTable.userId, user.id))
      .for("update");
    const target = mine.find((p) => p.id === input.id);
    if (!target) throw userError("auth.passkeys.gone");
    const usable = mine.filter((p) => rpId !== null && p.rpId === rpId);
    const losingTheLastOne =
      usable.length <= 1 && usable.some((p) => p.id === input.id);
    if (mandate && losingTheLastOne)
      throw userError("auth.passkeys.lastOne", { mandate });
    await tx
      .delete(passkeyTable)
      .where(
        and(eq(passkeyTable.id, input.id), eq(passkeyTable.userId, user.id)),
      );
    return target.name?.trim() || "unnamed";
  });

  await announce(
    user.id,
    user.username,
    activityText("members.passkeyRemoved", { name }),
  );
}

async function countMyPasskeys(userId: string): Promise<number> {
  const rows = await getDb()
    .select({ id: passkeyTable.id })
    .from(passkeyTable)
    .where(eq(passkeyTable.userId, userId));
  return rows.length;
}

async function announce(
  userId: string,
  actor: string,
  text: ActivityText,
): Promise<void> {
  const rows = await getDb()
    .select({ teamId: memberships.teamId })
    .from(memberships)
    .where(eq(memberships.userId, userId));
  for (const { teamId } of rows)
    await recordActivity("security", text, actor, null, teamId);
}
