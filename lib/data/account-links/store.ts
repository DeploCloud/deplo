import "server-only";

import { and, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm";

import type { DbTx, DrizzleClient } from "../../db/client";
import { accountLinks } from "../../db/schema/control-plane/account-links";
import { randomToken, sha256Hex } from "../../crypto";
import { newId, nowIso } from "../../ids";

type Db = DrizzleClient | DbTx;
export type AccountLinkKind = "activation" | "login";

export interface IssuedLink {
  url: string;
  expiresAt: string;
}

const PATH = { activation: "/activate", login: "/api/login-link" } as const;

export const liveLink = (kind: AccountLinkKind, rawToken: string) =>
  and(
    eq(accountLinks.tokenHash, sha256Hex(rawToken)),
    eq(accountLinks.kind, kind),
    isNull(accountLinks.usedAt),
    gt(accountLinks.expiresAt, sql`now()`),
  );

export async function insertLink(
  db: Db,
  base: string,
  link: {
    kind: AccountLinkKind;
    userId: string;
    ttlMs: number;
    targetTeamId?: string;
    targetAppId?: string;
  },
): Promise<IssuedLink> {
  const { ttlMs, ...row } = link;
  const rawToken = randomToken(24);
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  await db.insert(accountLinks).values({
    ...row,
    id: newId("alink"),
    tokenHash: sha256Hex(rawToken),
    expiresAt,
    createdAt: nowIso(),
  });
  return { url: `${base}${PATH[link.kind]}/${rawToken}`, expiresAt };
}

/** The one UPDATE that spends a link: null when it is unknown, used or expired. */
export async function consumeLink(
  db: Db,
  kind: AccountLinkKind,
  rawToken: string,
) {
  const [link] = await db
    .update(accountLinks)
    .set({ usedAt: nowIso() })
    .where(liveLink(kind, rawToken))
    .returning({
      userId: accountLinks.userId,
      targetTeamId: accountLinks.targetTeamId,
      targetAppId: accountLinks.targetAppId,
    });
  return link ?? null;
}

export async function voidActivationLinks(
  db: Db,
  userId: string,
): Promise<void> {
  await db
    .delete(accountLinks)
    .where(
      and(eq(accountLinks.userId, userId), eq(accountLinks.kind, "activation")),
    );
}

export async function dropSpentLoginLinks(
  db: Db,
  userId: string,
): Promise<void> {
  await db
    .delete(accountLinks)
    .where(
      and(
        eq(accountLinks.userId, userId),
        eq(accountLinks.kind, "login"),
        or(
          isNotNull(accountLinks.usedAt),
          lte(accountLinks.expiresAt, sql`now()`),
        ),
      ),
    );
}
