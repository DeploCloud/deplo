import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { getIP } from "better-auth/api";
import { generateRandomString, makeSignature } from "better-auth/crypto";
import { getDb } from "../db/client";
import {
  account as accountTable,
  session as sessionTable,
} from "../db/schema/auth";
import { users as usersTable } from "../db/schema/control-plane/identity";
import { hashPassword, passwordNeedsRehash } from "../crypto";
import {
  getAuth,
  isPasskeyNotVerified,
  requireAuth,
  sessionCookieNames,
} from "./better-auth";
import {
  authHeaders,
  keepAuthCookiesUsableOverHttp,
  setActiveTeamCookie,
} from "./session-cookies";
import { signedInUserId } from "./current-user";
import { SESSION_TTL_SECONDS } from "./session-constants";
import { markSessionAuthMethod, revokeAllSessions } from "./session-records";
import { LINK_SESSION } from "./link-sessions";
import { isStaffUser } from "./staff-two-factor";
import { userHasPasskey } from "../passkey-policy";
import { passkeyRelyingParty } from "../public-url";
import { ACTIVE_TEAM_COOKIE } from "../team-path";
import { userError } from "../i18n/user-error";
import type { AuthenticationResponseJSON } from "@simplewebauthn/browser";

export interface LoginResult {
  ok: boolean;
  error?: Error;
  requiresTwoFactor?: boolean;
}

// An unknown username falls through unchanged: no answer here differs, so this is not an account-existence oracle.
export async function emailForIdentifier(identifier: string): Promise<string> {
  const value = identifier.toLowerCase().trim();
  if (!value || value.includes("@")) return value;
  return (
    (
      await getDb()
        .select({ email: usersTable.email })
        .from(usersTable)
        .where(eq(sql`lower(${usersTable.username})`, value))
        .limit(1)
    )[0]?.email?.toLowerCase() ?? value
  );
}

export async function login(
  identifier: string,
  password: string,
): Promise<LoginResult> {
  const normalized = await emailForIdentifier(identifier);
  try {
    const res = await requireAuth().api.signInEmail({
      body: { email: normalized, password },
      headers: await authHeaders(),
      asResponse: false,
    });
    await keepAuthCookiesUsableOverHttp();
    // Suspension is checked only after the password verified, so it is never a pre-auth account-existence oracle.
    const account = (
      await getDb()
        .select({ id: usersTable.id, suspended: usersTable.suspended })
        .from(usersTable)
        .where(eq(sql`lower(${usersTable.email})`, normalized))
        .limit(1)
    )[0];
    if (account?.suspended) {
      await revokeAllSessions(account.id).catch(() => {});
      return { ok: false, error: userError("auth.signIn.suspended") };
    }
    // Fire-and-forget on purpose: a failed re-hash must never make a correct password look wrong.
    void upgradePasswordHash(normalized, password);
    if (res && "twoFactorRedirect" in res && res.twoFactorRedirect)
      return { ok: false, requiresTwoFactor: true };
    return { ok: true };
  } catch (e) {
    if (isCredentialRejection(e))
      return { ok: false, error: userError("auth.signIn.invalidCredentials") };
    throw e;
  }
}

async function upgradePasswordHash(
  normalizedEmail: string,
  password: string,
): Promise<void> {
  try {
    const rows = await getDb()
      .select({ id: accountTable.id, password: accountTable.password })
      .from(accountTable)
      .innerJoin(usersTable, eq(usersTable.id, accountTable.userId))
      .where(
        and(
          eq(sql`lower(${usersTable.email})`, normalizedEmail),
          eq(accountTable.providerId, "credential"),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row?.password || !passwordNeedsRehash(row.password)) return;
    const fresh = await hashPassword(password);
    await getDb()
      .update(accountTable)
      .set({ password: fresh, updatedAt: new Date() })
      .where(
        and(
          eq(accountTable.id, row.id),
          // The old hash is in the WHERE: a password changed in another tab must not be reverted by this re-hash.
          eq(accountTable.password, row.password),
        ),
      );
  } catch {}
}

function isCredentialRejection(e: unknown): boolean {
  const code = (e as { body?: { code?: string } } | null)?.body?.code;
  return (
    code === "INVALID_EMAIL_OR_PASSWORD" ||
    code === "USER_NOT_FOUND" ||
    code === "INVALID_PASSWORD" ||
    code === "CREDENTIAL_ACCOUNT_NOT_FOUND"
  );
}

export async function verifyTwoFactorCode(
  code: string,
  kind: "totp" | "backup",
): Promise<{ ok: true } | { ok: false; error: Error }> {
  const auth = requireAuth();
  const reqHeaders = await authHeaders();
  try {
    const res =
      kind === "backup"
        ? await auth.api.verifyBackupCode({
            body: { code },
            headers: reqHeaders,
          })
        : await auth.api.verifyTOTP({ body: { code }, headers: reqHeaders });
    // The account can be suspended between the password and the code.
    if (await endIfSuspended(res.user.id))
      return { ok: false, error: userError("auth.signIn.suspended") };
    await keepAuthCookiesUsableOverHttp();
    return { ok: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    return {
      ok: false,
      error: message
        ? new Error(message)
        : userError("auth.signIn.codeInvalid"),
    };
  }
}

export async function passkeyChallenge(): Promise<unknown> {
  if (!passkeyRelyingParty()) throw userError("auth.passkeys.needHttps");
  return requireAuth().api.generatePasskeyAuthenticationOptions({
    headers: await authHeaders(),
  });
}

export async function verifyPasskeyLogin(
  response: unknown,
): Promise<LoginResult> {
  let userId: string;
  try {
    const res = await requireAuth().api.verifyPasskeyAuthentication({
      body: { response: response as AuthenticationResponseJSON },
      headers: await authHeaders(),
    });
    userId = res.user.id;
    await markSessionAuthMethod(res.session.id, res.user.id, "passkey");
  } catch (e) {
    const fromAuth = Boolean(
      (e as { body?: { code?: string } } | null)?.body?.code,
    );
    const message = fromAuth && e instanceof Error ? e.message : "";
    return {
      ok: false,
      error: isPasskeyNotVerified(e)
        ? userError("auth.signIn.passkeyNotVerified")
        : message
          ? new Error(message)
          : userError("auth.signIn.passkeyFailed"),
    };
  }
  if (await endIfSuspended(userId))
    return { ok: false, error: userError("auth.signIn.suspended") };
  return { ok: true };
}

async function endIfSuspended(userId: string): Promise<boolean> {
  const rows = await getDb()
    .select({ suspended: usersTable.suspended })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!rows[0]?.suspended) return false;
  await logout();
  return true;
}

export async function startSessionFor(
  email: string,
  password: string,
  teamId?: string,
): Promise<void> {
  await requireAuth().api.signInEmail({
    body: { email: email.toLowerCase().trim(), password },
    headers: await authHeaders(),
    asResponse: false,
  });
  await keepAuthCookiesUsableOverHttp();
  if (teamId) await setActiveTeamCookie(teamId);
}

type AuthContext = Awaited<ReturnType<typeof requireAuth>["$context"]>;
type AuthCookie = AuthContext["authCookies"]["sessionToken"];

async function setSignedCookie(
  ctx: AuthContext,
  cookie: AuthCookie,
  value: string,
  maxAge: number,
): Promise<void> {
  const signature = await makeSignature(value, ctx.secret);
  (await cookies()).set(cookie.name, `${value}.${signature}`, {
    ...cookie.attributes,
    maxAge,
  } as Parameters<Awaited<ReturnType<typeof cookies>>["set"]>[2]);
}

const TWO_FACTOR_TTL_SECONDS = 10 * 60;

// What Better Auth's two-factor plugin leaves behind after a right password; its verify endpoints read nothing else.
async function startTwoFactorStep(
  ctx: AuthContext,
  userId: string,
): Promise<void> {
  const identifier = `2fa-${generateRandomString(20)}`;
  const expiresAt = new Date(Date.now() + TWO_FACTOR_TTL_SECONDS * 1000);
  for (const row of [
    { identifier, value: userId, expiresAt },
    { identifier: `2fa-attempts-${identifier}`, value: "0", expiresAt },
  ])
    await ctx.internalAdapter.createVerificationValue(row);
  await setSignedCookie(
    ctx,
    ctx.createAuthCookie("two_factor"),
    identifier,
    TWO_FACTOR_TTL_SECONDS,
  );
}

// Their row is locked, as it is by whoever promotes them: a session is either marked in time to be ended with the promotion, or refused here.
async function markLinkSession(id: string, userId: string): Promise<void> {
  const staff = await getDb().transaction(async (tx) => {
    await tx
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .for("update");
    const now = await isStaffUser(userId, tx);
    if (now) await tx.delete(sessionTable).where(eq(sessionTable.id, id));
    else
      await tx
        .update(sessionTable)
        .set({ authMethod: LINK_SESSION })
        .where(eq(sessionTable.id, id));
    return now;
  });
  if (staff) throw userError("accountLinks.staff");
}

/** Signs in the person a verified login link names, with no password. Answers the step they still owe: until then there is no session. */
export async function startSessionForUser(
  userId: string,
  teamId?: string,
): Promise<"code" | "passkey" | null> {
  const [user] = await getDb()
    .select({
      suspended: usersTable.suspended,
      twoFactorEnabled: usersTable.twoFactorEnabled,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!user) throw userError("account.userNotFound");
  if (user.suspended) throw userError("auth.signIn.suspended");
  if (await isStaffUser(userId)) throw userError("accountLinks.staff");

  let owed: "code" | "passkey" | null = null;
  if ((await signedInUserId()) !== userId) {
    // First: with somebody else's session still here, the code would be checked against them.
    await logout();
    const ctx = await requireAuth().$context;
    if (user.twoFactorEnabled) {
      owed = "code";
      await startTwoFactorStep(ctx, userId);
    } else if (await userHasPasskey(userId)) owed = "passkey";
    else {
      const from = await authHeaders();
      const session = await ctx.internalAdapter.createSession(userId, false, {
        ipAddress: getIP(from, ctx.options) ?? "",
        userAgent: from.get("user-agent") ?? "",
      });
      await markLinkSession(session.id, userId);
      await setSignedCookie(
        ctx,
        ctx.authCookies.sessionToken,
        session.token,
        SESSION_TTL_SECONDS,
      );
    }
    await keepAuthCookiesUsableOverHttp();
  }
  if (teamId) await setActiveTeamCookie(teamId);
  return owed;
}

export async function logout() {
  const auth = getAuth();
  if (auth)
    await auth.api
      .signOut({ headers: await authHeaders() })
      .catch(() => undefined);
  const store = await cookies();
  for (const name of sessionCookieNames()) store.delete(name);
  store.delete(ACTIVE_TEAM_COOKIE);
}
