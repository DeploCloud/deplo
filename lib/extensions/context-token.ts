import "server-only";

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import { b64url, deriveKey } from "../crypto";

// Architecture §10: binds a page's channel to one installation, person, session and team, never to a permission.
export const CONTEXT_TOKEN_TTL_MS = 10 * 60_000;
const PREFIX = "ect1";

export interface ContextClaims {
  installationId: string;
  slug: string;
  userId: string;
  sessionId: string;
  // Null for a page of the instance area, which lives in no team.
  teamId: string | null;
  // Milliseconds since the epoch.
  expiresAt: number;
  id: string;
}

const sign = (body: string) =>
  b64url(
    createHmac("sha256", deriveKey("extension-context")).update(body).digest(),
  );

/** `ect1.<claims>.<hmac>`, valid for ten minutes. */
export function signContextToken(
  claims: Omit<ContextClaims, "expiresAt" | "id">,
  now = Date.now(),
): { token: string; claims: ContextClaims } {
  const full: ContextClaims = {
    ...claims,
    expiresAt: now + CONTEXT_TOKEN_TTL_MS,
    id: randomUUID(),
  };
  const body = `${PREFIX}.${b64url(JSON.stringify(full))}`;
  return { token: `${body}.${sign(body)}`, claims: full };
}

/** The claims of a token this panel signed and that has not expired, or null. */
export function verifyContextToken(
  token: unknown,
  now = Date.now(),
): ContextClaims | null {
  if (typeof token !== "string" || token.length > 2_000) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== PREFIX) return null;
  const body = `${parts[0]}.${parts[1]}`;
  const given = Buffer.from(parts[2]);
  const expected = Buffer.from(sign(body));
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return null;
  try {
    const c = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf8"),
    ) as ContextClaims;
    const strings = [c.installationId, c.slug, c.userId, c.sessionId];
    if (c.teamId !== null) strings.push(c.teamId);
    if (
      !strings.every((s) => typeof s === "string" && s) ||
      typeof c.expiresAt !== "number" ||
      c.expiresAt <= now
    )
      return null;
    return c;
  } catch {
    return null;
  }
}
