import { GraphQLError } from "graphql";

import { builder } from "../builder";
import { ViewerRef } from "./viewer";
import { z } from "zod";
import { cookies, headers } from "next/headers";
import {
  createAccountWithTeam,
  createAccountWithTeams,
} from "@/lib/auth/create-account";
import { completeSetup, finishSetup } from "@/lib/auth/setup";
import {
  login,
  logout,
  emailForIdentifier,
  startSessionFor,
  verifyTwoFactorCode,
  passkeyChallenge,
  verifyPasskeyLogin,
} from "@/lib/auth/sign-in";
import { getCurrentUser } from "@/lib/auth/current-user";
import {
  consumeRegistrationLink,
  getRegistrationLinkInfo,
  getRegistrationLinkAssignments,
} from "@/lib/data/members/registration-redeem";
import { activate } from "@/lib/data/account-links/activation";
import { normalizeUsername, USERNAME_MAX, USERNAME_MIN } from "@/lib/username";
import { assertValidUsername } from "@/lib/auth/credential-rules";
import {
  userError,
  type ErrorKey,
  type UserError,
} from "@/lib/i18n/user-error";
import { safeMessage } from "../mask-error";
import { MAX_AVATAR_STRING_LEN } from "@/lib/apps/avatar-shared";
import {
  clearLoginLimits,
  loginAccountLimits,
  rateLimit,
  refundRateLimit,
  tooManyAttempts,
} from "@/lib/security";
import { clientAddressKey } from "@/lib/http/client-address";
import { noteFailedLogin } from "@/lib/notify/security";
import { sha256Hex } from "@/lib/crypto";
import { pickTwoFactorCookie } from "@/lib/auth/session-constants";
import { cookiesAreSecure, requestIsHttps } from "@/lib/public-url";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { verification } from "@/lib/db/schema/auth";
import { users } from "@/lib/db/schema/control-plane/identity";

async function clientKey(scope: string): Promise<string> {
  return `${scope}:${clientAddressKey(await headers())}`;
}

async function pendingTwoFactorCookie(): Promise<string | null> {
  const store = await cookies();
  return pickTwoFactorCookie(
    (name) => store.get(name)?.value,
    cookiesAreSecure(),
    await requestIsHttps(),
  );
}

async function pendingLoginKey(): Promise<
  { key: string; limit: number; windowMs: number }[]
> {
  const pending = await pendingTwoFactorCookie();
  return pending
    ? [
        {
          key: `2fa-attempt:${sha256Hex(pending).slice(0, 32)}`,
          limit: 5,
          windowMs: 15 * 60_000,
        },
      ]
    : [];
}

async function pendingLoginEmail(): Promise<string | null> {
  const pending = await pendingTwoFactorCookie();
  if (!pending) return null;
  const identifier = pending.split(".")[0];
  if (!identifier) return null;
  const rows = await getDb()
    .select({ email: users.email })
    .from(verification)
    .innerJoin(users, eq(users.id, verification.value))
    .where(eq(verification.identifier, identifier))
    .limit(1);
  return rows[0]?.email ?? null;
}

// Every bucket counts on every attempt - an `||` chain short-circuited and left one uncounted.
async function checkLimits(
  checks: { key: string; limit: number; windowMs: number }[],
): Promise<UserError | null> {
  const results = await Promise.all(
    checks.map((c) =>
      rateLimit(c.key, { limit: c.limit, windowMs: c.windowMs }),
    ),
  );
  const worst = results.reduce(
    (w, r) => (r.ok ? w : Math.max(w, r.retryAfterSec)),
    0,
  );
  if (worst <= 0) return null;
  return worst > 120
    ? userError("auth.tooManyAttempts.minutes", {
        minutes: Math.ceil(worst / 60),
      })
    : tooManyAttempts(worst);
}

// A schema message is an error key; zod's own (a length cap) stays as zod wrote it.
const key = (k: ErrorKey) => k;
function invalidInput(error: z.ZodError, fallback = "Invalid input"): Error {
  const message = error.issues[0]?.message ?? fallback;
  return /^[a-z]+(\.\w+)+$/i.test(message)
    ? userError(message as ErrorKey)
    : new Error(message);
}

const AuthPayloadRef = builder
  .objectRef<{
    viewer: Awaited<ReturnType<typeof getCurrentUser>>;
    requiresTwoFactor?: boolean;
  }>("AuthPayload")
  .implement({
    fields: (t) => ({
      viewer: t.field({
        type: ViewerRef,
        nullable: true,
        resolve: (p) => p.viewer,
      }),
      requiresTwoFactor: t.boolean({
        description:
          "The password was correct but the account has 2FA: no session yet. Send a code to `verifyTwoFactorLogin`.",
        resolve: (p) => p.requiresTwoFactor ?? false,
      }),
    }),
  });

const loginSchema = z.object({
  email: z.string().trim().min(1, key("auth.signIn.identifierRequired")),
  password: z.string().min(1, key("auth.signIn.passwordRequired")),
});

const setupSchema = z.object({
  username: z
    .string()
    .min(USERNAME_MIN, key("auth.setup.usernameTooShort"))
    .max(USERNAME_MAX)
    .nullish(),
  teamName: z.string().min(1, key("teams.nameRequired")).max(80),
  name: z.string().trim().min(1, key("auth.setup.yourNameRequired")).max(80),
  email: z.string().email(key("auth.setup.emailInvalid")),
  password: z.string().min(8, key("auth.setup.passwordTooShort")).max(200),
  image: z.string().max(MAX_AVATAR_STRING_LEN).nullish(),
  teamImage: z.string().max(MAX_AVATAR_STRING_LEN).nullish(),
  key: z.string().max(200).nullish(),
});

const finishSetupSchema = setupSchema.omit({ email: true, key: true });

const registerSchema = z.object({
  token: z.string().min(8).max(200),
  username: z.string().min(USERNAME_MIN).max(USERNAME_MAX),
  name: z.string().trim().min(1, key("account.nameRequired")).max(80),
  email: z.string().email(),
  password: z.string().min(8).max(200),
  teamName: z.string().min(1).max(80).nullish(),
  image: z.string().max(MAX_AVATAR_STRING_LEN).nullish(),
  teamImage: z.string().max(MAX_AVATAR_STRING_LEN).nullish(),
});

builder.mutationFields((t) => ({
  login: t.field({
    type: AuthPayloadRef,
    description: "Sign in with email + password. Sets the session cookie.",
    args: {
      email: t.arg.string({ required: true }),
      password: t.arg.string({ required: true }),
    },
    resolve: async (_r, args) => {
      const parsed = loginSchema.safeParse(args);
      if (!parsed.success) throw invalidInput(parsed.error);
      const email = await emailForIdentifier(parsed.data.email);
      // Per-account AND per-client, never one global counter: that one locks every user out.
      const limited = await checkLimits([
        ...loginAccountLimits(email),
        { key: await clientKey("login"), limit: 30, windowMs: 60_000 },
      ]);
      if (limited) throw limited;
      const res = await login(email, parsed.data.password);
      // The password was right: the guessing it counted is over.
      if (res.ok || res.requiresTwoFactor) await clearLoginLimits(email);
      if (res.requiresTwoFactor)
        return { viewer: null, requiresTwoFactor: true };
      if (!res.ok) {
        void noteFailedLogin(email);
        throw res.error ?? userError("auth.signIn.invalidCredentials");
      }
      return { viewer: await getCurrentUser() };
    },
  }),
  verifyTwoFactorLogin: t.field({
    type: AuthPayloadRef,
    description:
      "Finish a login that returned `requiresTwoFactor`, with a TOTP code or a recovery code.",
    args: {
      code: t.arg.string({ required: true }),
      recoveryCode: t.arg.boolean({ required: false }),
    },
    resolve: async (_r, args) => {
      const code = args.code.trim();
      if (!code) throw userError("auth.signIn.codeRequired");
      const who = await pendingLoginEmail();
      // No account behind the cookie is no sign-in to finish, and no per-account cap to count on.
      if (!who) throw userError("auth.signIn.codeInvalid");
      const limited = await checkLimits([
        { key: await clientKey("2fa"), limit: 5, windowMs: 15 * 60_000 },
        ...(await pendingLoginKey()),
        {
          key: `2fa-account:${sha256Hex(who)}`,
          limit: 10,
          windowMs: 60 * 60_000,
        },
      ]);
      if (limited) {
        // The limit stops the guessing before the alert's own count is reached.
        void noteFailedLogin(who);
        throw limited;
      }
      const res = await verifyTwoFactorCode(
        code,
        args.recoveryCode ? "backup" : "totp",
      );
      if (!res.ok) {
        void noteFailedLogin(who);
        throw res.error;
      }
      await refundRateLimit(await clientKey("2fa"));
      return { viewer: await getCurrentUser() };
    },
  }),
  passkeyChallenge: t.field({
    type: "JSON",
    description:
      "Options for `navigator.credentials.get`. Public: this is the START of a sign-in, so there is no session yet.",
    resolve: async () => {
      const limited = await checkLimits([
        { key: await clientKey("passkey"), limit: 20, windowMs: 60_000 },
      ]);
      if (limited) throw limited;
      return passkeyChallenge();
    },
  }),
  verifyPasskeyLogin: t.field({
    type: AuthPayloadRef,
    description:
      "Finish a passkey sign-in with what the authenticator produced. Sets the session cookie.",
    args: { response: t.arg({ type: "JSON", required: true }) },
    resolve: async (_r, { response }) => {
      const limited = await checkLimits([
        {
          key: await clientKey("passkey-verify"),
          limit: 10,
          windowMs: 15 * 60_000,
        },
      ]);
      if (limited) throw limited;
      const res = await verifyPasskeyLogin(response);
      if (!res.ok) throw res.error ?? userError("auth.signIn.passkeyFailed");
      await refundRateLimit(await clientKey("passkey-verify"));
      return { viewer: await getCurrentUser() };
    },
  }),
  completeSetup: t.field({
    type: AuthPayloadRef,
    description: "First-run setup: create the first account + team. Signs in.",
    args: {
      username: t.arg.string(),
      teamName: t.arg.string({ required: true }),
      name: t.arg.string({ required: true }),
      email: t.arg.string({ required: true }),
      password: t.arg.string({ required: true }),
      image: t.arg.string(),
      teamImage: t.arg.string(),
      key: t.arg.string(),
    },
    resolve: async (_r, args) => {
      const parsed = setupSchema.safeParse(args);
      if (!parsed.success) throw invalidInput(parsed.error);
      const limited = await checkLimits([
        { key: await clientKey("setup"), limit: 10, windowMs: 60_000 },
      ]);
      if (limited) throw limited;
      const res = await completeSetup(parsed.data);
      if (!res.ok)
        throw new GraphQLError(safeMessage(res.error), {
          extensions: res.field ? { field: res.field } : undefined,
        });
      return { viewer: await getCurrentUser() };
    },
  }),
  finishSetup: t.field({
    type: AuthPayloadRef,
    authScopes: { loggedIn: true },
    description:
      "Finish an account the installer created with a temporary password: profile, new password, team. Signs in again.",
    args: {
      username: t.arg.string(),
      teamName: t.arg.string({ required: true }),
      name: t.arg.string({ required: true }),
      password: t.arg.string({ required: true }),
      image: t.arg.string(),
      teamImage: t.arg.string(),
    },
    resolve: async (_r, args) => {
      const parsed = finishSetupSchema.safeParse(args);
      if (!parsed.success) throw invalidInput(parsed.error);
      const limited = await checkLimits([
        { key: await clientKey("setup"), limit: 10, windowMs: 60_000 },
      ]);
      if (limited) throw limited;
      const res = await finishSetup(parsed.data);
      if (!res.ok)
        throw new GraphQLError(safeMessage(res.error), {
          extensions: res.field ? { field: res.field } : undefined,
        });
      return { viewer: await getCurrentUser() };
    },
  }),
  registerThroughLink: t.field({
    type: AuthPayloadRef,
    description:
      "Create a new account + team via a single-use registration link. Signs in.",
    args: {
      token: t.arg.string({ required: true }),
      username: t.arg.string({ required: true }),
      name: t.arg.string({ required: true }),
      email: t.arg.string({ required: true }),
      password: t.arg.string({ required: true }),
      teamName: t.arg.string({ required: false }),
      image: t.arg.string(),
      teamImage: t.arg.string(),
    },
    resolve: async (_r, args) => {
      const parsed = registerSchema.safeParse(args);
      if (!parsed.success) throw invalidInput(parsed.error, "Invalid");
      const limited = await checkLimits([
        {
          key: await clientKey("register:ip"),
          limit: 10,
          windowMs: 60_000,
        },
        {
          key: `register:token:${parsed.data.token.slice(0, 12)}`,
          limit: 8,
          windowMs: 60_000,
        },
      ]);
      if (limited) throw userError("auth.tooManyAttempts.shortly");

      const username = normalizeUsername(parsed.data.username);
      assertValidUsername(username);

      // Team handling follows the link's stored mode, never anything the client sent.
      const info = await getRegistrationLinkInfo(parsed.data.token);
      if (!info.valid) throw userError("auth.register.linkInvalid");
      const guard = (tx: Parameters<typeof consumeRegistrationLink>[0]) =>
        consumeRegistrationLink(tx, parsed.data.token, username);

      let activeTeamId: string;
      if (info.mode === "existing_teams") {
        const assignments = await getRegistrationLinkAssignments(
          parsed.data.token,
        );
        const res = await createAccountWithTeams(
          {
            username,
            name: parsed.data.name,
            email: parsed.data.email,
            password: parsed.data.password,
            image: parsed.data.image,
          },
          assignments,
          { guard },
        );
        activeTeamId = res.activeTeamId;
      } else {
        const teamName = parsed.data.teamName?.trim();
        if (!teamName) throw userError("auth.register.teamNameRequired");
        const res = await createAccountWithTeam(
          {
            username,
            name: parsed.data.name,
            email: parsed.data.email,
            password: parsed.data.password,
            teamName,
            image: parsed.data.image,
            teamImage: parsed.data.teamImage,
          },
          { guard },
        );
        activeTeamId = res.team.id;
      }
      await startSessionFor(
        parsed.data.email,
        parsed.data.password,
        activeTeamId,
      );
      return { viewer: await getCurrentUser() };
    },
  }),
  activateAccount: t.field({
    type: AuthPayloadRef,
    description:
      "Choose the first password of an account through its single-use activation link. Signs in.",
    args: {
      token: t.arg.string({ required: true }),
      password: t.arg.string({ required: true }),
    },
    resolve: async (_r, { token, password }) => {
      const limited = await checkLimits([
        { key: await clientKey("activate:ip"), limit: 10, windowMs: 60_000 },
        {
          key: `activate:token:${token.slice(0, 12)}`,
          limit: 8,
          windowMs: 60_000,
        },
      ]);
      if (limited) throw userError("auth.tooManyAttempts.shortly");
      await activate(token, password);
      return { viewer: await getCurrentUser() };
    },
  }),
  logout: t.field({
    type: "Boolean",
    description: "Clear the session + active-team cookies.",
    resolve: async () => {
      await logout();
      return true;
    },
  }),
}));
