import "server-only";

// The passkey plugin loads @peculiar/x509 3, which throws at import without it.
import "reflect-metadata";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { haveIBeenPwned } from "better-auth/plugins/haveibeenpwned";
import { twoFactor } from "better-auth/plugins/two-factor";
import { oauthProvider } from "@better-auth/oauth-provider";
import { passkey } from "@better-auth/passkey";
import { and, eq, gt, isNull, notExists, or, sql } from "drizzle-orm";
import { getDb, hasTestDb, type DrizzleClient } from "@/lib/db/client";
import { isPostgresEnabled } from "@/lib/db/pg";
import { schema } from "@/lib/db/schema";
import { oauthConsent } from "@/lib/db/schema/auth";
import { apiTokens } from "@/lib/db/schema/control-plane/api-tokens";
import {
  deriveKey,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from "@/lib/crypto";
import { PWNED_PASSWORD_MESSAGE } from "@/lib/pwned-password";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";
import { translateError } from "@/lib/i18n/user-error";
import { newId, nowIso } from "@/lib/ids";
import { brandName } from "@/lib/branding/current";
import {
  cookiesAreSecure,
  passkeyRelyingParty,
  publicBaseUrl,
} from "@/lib/public-url";
import { MCP_RESOURCE_PATH } from "@/lib/auth/oauth-metadata";
import { SESSION_TTL_SECONDS } from "./session-constants";

export { sessionCookieNames } from "./session-constants";

// Network only: ctx.request is absent for the auth.api.* calls in lib/data/account/two-factor.ts, which verify a code first.
const twoFactorGate = createAuthMiddleware(async (ctx) => {
  if (!ctx.path.startsWith("/two-factor/") || !ctx.request) return;
  throw new APIError("FORBIDDEN", {
    message:
      "Two-factor settings are changed through Deplo, which asks for a code first.",
    code: "TWO_FACTOR_STEP_UP_REQUIRED",
  });
});

const passkeyGate = createAuthMiddleware(async (ctx) => {
  if (!ctx.path.startsWith("/passkey/") || !ctx.request) return;
  throw new APIError("FORBIDDEN", {
    message:
      "Passkeys are managed through Deplo, which asks for your password first.",
    code: "PASSKEY_STEP_UP_REQUIRED",
  });
});

// Deplo's own sign-in is the only path that limits per ACCOUNT, raises failed_logins and refuses a suspended account.
const DEPLO_OWNED_AUTH_PATHS = [
  "/sign-in/",
  "/sign-up/",
  "/change-password",
  "/verify-password",
  "/set-password",
  "/change-email",
  "/update-user",
  "/delete-user",
  "/list-sessions",
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/forget-password",
  "/reset-password",
  "/request-password-reset",
] as const;

export function isDeploOwnedAuthPath(path: string): boolean {
  return DEPLO_OWNED_AUTH_PATHS.some((p) => path.startsWith(p));
}

const deploOwnedGate = createAuthMiddleware(async (ctx) => {
  if (!ctx.request) return;
  if (!isDeploOwnedAuthPath(ctx.path)) return;
  throw new APIError("FORBIDDEN", {
    message:
      "Accounts are managed through Deplo, which rate-limits sign-ins per account and records failed attempts. Use the dashboard.",
    code: "DEPLO_OWNED_ENDPOINT",
  });
});

const PASSKEY_NOT_VERIFIED = "PASSKEY_USER_VERIFICATION_REQUIRED";

export function isPasskeyNotVerified(e: unknown): boolean {
  return (
    (e as { body?: { code?: string } } | null)?.body?.code ===
    PASSKEY_NOT_VERIFIED
  );
}

// A passkey SATISFIES a team's two-factor mandate (ADR-0024), so an unverified ceremony cannot be shrugged off here.
const requireUserVerified = ({
  verification,
}: {
  verification: {
    registrationInfo?: { userVerified: boolean };
    authenticationInfo?: { userVerified: boolean };
  };
}): void => {
  const verified =
    verification.authenticationInfo?.userVerified ??
    verification.registrationInfo?.userVerified;
  if (verified) return;
  throw new APIError("UNAUTHORIZED", {
    message: translateError(DEFAULT_LOCALE, "auth.signIn.passkeyNotVerified"),
    code: PASSKEY_NOT_VERIFIED,
  });
};

const silentAuthorizeGate = createAuthMiddleware(async (ctx) => {
  if (!ctx.path.startsWith("/oauth2/authorize") || !ctx.request) return;
  const prompt = new URL(ctx.request.url).searchParams.get("prompt");
  if (!prompt?.split(/\s+/).includes("none")) return;
  throw new APIError("BAD_REQUEST", {
    error: "interaction_required",
    error_description:
      "Deplo always asks the person before connecting an app. Retry without prompt=none.",
  });
});

// An approval lasts as long as the connection it made: without one, the app would get a code no connection backs and never the approval page.
const deadApprovalGate = createAuthMiddleware(async (ctx) => {
  if (!ctx.path.startsWith("/oauth2/authorize") || !ctx.request) return;
  const clientId = new URL(ctx.request.url).searchParams.get("client_id");
  if (!clientId) return;
  const db = getDb();
  await db.delete(oauthConsent).where(
    and(
      eq(oauthConsent.clientId, clientId),
      notExists(
        db
          .select({ one: sql`1` })
          .from(apiTokens)
          .where(
            and(
              eq(apiTokens.oauthClientId, oauthConsent.clientId),
              eq(apiTokens.userId, oauthConsent.userId),
              or(
                isNull(apiTokens.expiresAt),
                gt(apiTokens.expiresAt, nowIso()),
              ),
            ),
          ),
      ),
    ),
  );
});

const authorizeGates = createAuthMiddleware(async (ctx) => {
  await twoFactorGate(ctx);
  await passkeyGate(ctx);
  await deploOwnedGate(ctx);
  await silentAuthorizeGate(ctx);
  await deadApprovalGate(ctx);
});

// A read sent just before the session was swapped lands after it: clearing the cookie would drop the new one.
const readsKeepCookies = createAuthMiddleware(async (ctx) => {
  if (ctx.path === "/get-session" && !ctx.context.returned)
    ctx.context.responseHeaders?.delete("set-cookie");
});

function oauthProviderOptions() {
  const base = publicBaseUrl() ?? "";
  return {
    loginPage: "/login",
    consentPage: "/oauth/consent",

    allowDynamicClientRegistration: true,
    allowUnauthenticatedClientRegistration: true,
    // Agents on a computer listen on localhost and rarely send application_type: read as "web" they are refused.
    clientRegistrationDefaultApplicationType: "infer" as const,

    grantTypes: ["authorization_code" as const, "refresh_token" as const],

    clientPrivileges: () => false,

    resources: [`${base}${MCP_RESOURCE_PATH}`],

    clientRegistrationDefaultResources: [`${base}${MCP_RESOURCE_PATH}`],

    disableJwtPlugin: true,
    storeTokens: { hash: (token: string) => sha256Hex(token) },
    prefix: {
      opaqueAccessToken: "dplo_at_",
      refreshToken: "dplo_rt_",
      clientSecret: "dplo_cs_",
    },

    cachedTrustedClients: new Set<string>(),

    // The user model IS the users table (ADR-0014), so a default set would leak is_instance_admin and suspended.
    customUserInfoClaims: ({
      user,
    }: {
      user: { id: string; name?: string | null; email?: string | null };
    }) => ({
      sub: user.id,
      name: user.name ?? null,
      email: user.email ?? null,
    }),
  };
}

function passkeyOptions() {
  const rp = passkeyRelyingParty();
  return {
    rpID: rp?.rpId ?? "localhost",
    rpName: brandName(),
    origin: rp?.origin ?? null,
    authenticatorSelection: {
      residentKey: "required" as const,
      userVerification: "required" as const,
    },
    registration: {
      requireSession: false,
      afterVerification: requireUserVerified,
    },
    authentication: { afterVerification: requireUserVerified },
  };
}

function createAuth(db: DrizzleClient) {
  return betterAuth({
    appName: brandName(),
    secret: deriveKey("better-auth").toString("hex"),
    baseURL: publicBaseUrl() ?? undefined,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    user: { modelName: "users" },
    emailAndPassword: {
      enabled: true,
      // Better Auth must never INSERT into users: it knows nothing about that table's NOT NULL columns (ADR-0014).
      disableSignUp: true,
      minPasswordLength: 8,
      password: {
        hash: (password) => hashPassword(password),
        verify: ({ hash, password }) => verifyPassword(password, hash),
      },
    },
    session: {
      expiresIn: SESSION_TTL_SECONDS,
      updateAge: 60 * 15,
    },
    advanced: {
      useSecureCookies: cookiesAreSecure(),
      cookiePrefix: "deplo",
      database: {
        generateId: () => newId("bas"),
        // `users` is Deplo's own table and Better Auth never inserts into it (disableSignUp above),
        // so its NOT NULL columns are not the drift the 1.7.3 validator reads them as.
        validateSchema: false,
      },
      ipAddress: {
        // Deplo writes it from clientAddress() on every way in: the auth route and authRequestHeaders.
        ipAddressHeaders: ["x-real-ip"],
      },
    },
    hooks: { before: authorizeGates, after: readsKeepCookies },
    plugins: [
      // No issuer of its own: the authenticator app names the entry after appName, the brand.
      twoFactor(),
      haveIBeenPwned({
        customPasswordCompromisedMessage: PWNED_PASSWORD_MESSAGE,
      }),
      oauthProvider(oauthProviderOptions()),
      passkey(passkeyOptions()),
      // MUST stay last: it is an after hook forwarding Set-Cookie, so anything appended after it is not seen.
      nextCookies(),
    ],
  });
}

let instance: ReturnType<typeof createAuth> | null = null;
let instanceDb: DrizzleClient | null = null;
let instanceEpoch = -1;
// The passkey name and the TOTP issuer are read when Better Auth is built, so a new brand builds it again.
let instanceBrand = "";

const EPOCH_KEY = Symbol.for("deplo.auth.epoch");
const ge = globalThis as unknown as { [EPOCH_KEY]?: number };

export function getAuth(): ReturnType<typeof createAuth> | null {
  if (!isPostgresEnabled() && !hasTestDb()) return null;
  const db = getDb();
  const epoch = ge[EPOCH_KEY] ?? 0;
  if (
    !instance ||
    instanceDb !== db ||
    instanceEpoch !== epoch ||
    instanceBrand !== brandName()
  ) {
    instanceDb = db;
    instanceEpoch = epoch;
    instanceBrand = brandName();
    instance = createAuth(db);
  }
  return instance;
}

export function resetAuth(): void {
  ge[EPOCH_KEY] = (ge[EPOCH_KEY] ?? 0) + 1;
  instance = null;
  instanceDb = null;
}

export function requireAuth(): NonNullable<ReturnType<typeof getAuth>> {
  const auth = getAuth();
  if (!auth)
    throw new Error("Authentication is unavailable: no database configured");
  return auth;
}
