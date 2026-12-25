import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb, type DbTx, type DrizzleClient } from "../db/client";
import { account as accountTable } from "../db/schema/auth";
import { hashPassword, verifyPassword } from "../crypto";
import { newId } from "../ids";
import { userError } from "../i18n/user-error";

export async function insertCredentialAccount(
  db: DrizzleClient | DbTx,
  userId: string,
  password: string,
): Promise<void> {
  await db.insert(accountTable).values({
    id: newId("bacc"),
    userId,
    accountId: userId,
    providerId: "credential",
    password: await hashPassword(password),
  });
}

async function storedPassword(
  db: DrizzleClient | DbTx,
  userId: string,
): Promise<string | null> {
  const rows = await db
    .select({ password: accountTable.password })
    .from(accountTable)
    .where(
      and(
        eq(accountTable.userId, userId),
        eq(accountTable.providerId, "credential"),
      ),
    )
    .limit(1);
  return rows[0]?.password ?? null;
}

/** False for someone created without one, until their activation link is used. */
export async function userHasPassword(
  userId: string,
  tx?: DbTx,
): Promise<boolean> {
  return Boolean(await storedPassword(tx ?? getDb(), userId));
}

export async function verifyUserPassword(
  userId: string,
  password: string,
): Promise<boolean> {
  const stored = await storedPassword(getDb(), userId);
  if (!stored) throw userError("account.passwordMissing");
  return await verifyPassword(password, stored);
}

export async function setUserPassword(
  userId: string,
  password: string,
  tx?: DbTx,
): Promise<void> {
  const db = tx ?? getDb();
  const updated = await db
    .update(accountTable)
    .set({ password: await hashPassword(password), updatedAt: new Date() })
    .where(
      and(
        eq(accountTable.userId, userId),
        eq(accountTable.providerId, "credential"),
      ),
    )
    .returning({ id: accountTable.id });
  if (updated.length === 0) await insertCredentialAccount(db, userId, password);
}
