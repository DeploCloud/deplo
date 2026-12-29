import "server-only";

import { assertUser, currentSessionAuthMethod } from "../../auth/current-user";
import { verifyUserPassword } from "../../auth/password-credential";
import { authHeaders } from "../../auth/session-cookies";
import { verifyTwoFactorCode } from "../../auth/sign-in";
import { requireAuth } from "../../auth/better-auth";
import { requirePersonalSession } from "../../auth/request-context";
import { twoFactorMandateForCurrentUser } from "../../membership";
import { userHasPasskey } from "../../passkey-policy";
import { rateLimit, tooManyAttempts } from "../../security";
import { userError } from "../../i18n/user-error";

const STEP_UP_LIMIT = { limit: 6, windowMs: 5 * 60_000 };

interface TwoFactorEnrolment {
  totpUri: string;
  recoveryCodes: string[];
}

export async function stepUpPassword(password: string) {
  const user = await assertUser();
  const limit = await rateLimit(`2fa-step-up:${user.id}`, STEP_UP_LIMIT);
  if (!limit.ok) throw tooManyAttempts(limit.retryAfterSec);
  if (!(await verifyUserPassword(user.id, password)))
    throw userError("account.passwordWrong");
  return user;
}

export async function stepUpCode(code: string) {
  const value = code.trim();
  if (!value) throw userError("auth.twoFactor.codeRequired");
  const user = await assertUser();
  const limit = await rateLimit(`2fa-code:${user.id}`, {
    limit: 10,
    windowMs: 15 * 60_000,
  });
  if (!limit.ok) throw tooManyAttempts(limit.retryAfterSec);
  const res = await verifyTwoFactorCode(
    value,
    /^\d{6}$/.test(value) ? "totp" : "backup",
  );
  if (!res.ok) throw res.error;
}

// A factor already on the account vouches for the next one; only the first is password-only.
export async function stepUpExistingFactor(
  user: { id: string; twoFactorEnabled: boolean },
  code?: string | null,
): Promise<void> {
  if ((await currentSessionAuthMethod()) === "passkey") return;
  if (user.twoFactorEnabled) return stepUpCode(code ?? "");
  if (await userHasPasskey(user.id))
    throw userError("auth.twoFactor.passkeyFirst");
}

export async function startTwoFactorEnrolment(
  password: string,
): Promise<TwoFactorEnrolment> {
  requirePersonalSession("two-factor settings");
  const user = await stepUpPassword(password);
  if (user.twoFactorEnabled) throw userError("auth.twoFactor.alreadyOn");
  await stepUpExistingFactor(user);
  const res = await requireAuth().api.enableTwoFactor({
    body: { password, method: "totp" },
    headers: await authHeaders(),
  });
  if (res.method !== "totp") throw userError("auth.twoFactor.setupFailed");
  return { totpUri: res.totpURI, recoveryCodes: res.backupCodes };
}

export async function confirmTwoFactorEnrolment(code: string): Promise<void> {
  requirePersonalSession("two-factor settings");
  const user = await assertUser();
  const limit = await rateLimit(`2fa-step-up:${user.id}`, STEP_UP_LIMIT);
  if (!limit.ok) throw tooManyAttempts(limit.retryAfterSec);
  await stepUpCode(code);
}

export async function disableTwoFactor(input: {
  password: string;
  code: string;
}): Promise<void> {
  requirePersonalSession("two-factor settings");
  const user = await stepUpPassword(input.password);
  const mandate = (await userHasPasskey(user.id))
    ? null
    : await twoFactorMandateForCurrentUser();
  if (mandate) throw userError("auth.twoFactor.cannotTurnOff", { mandate });
  await stepUpCode(input.code);
  await requireAuth().api.disableTwoFactor({
    body: { password: input.password },
    headers: await authHeaders(),
  });
}

export async function regenerateRecoveryCodes(input: {
  password: string;
  code: string;
}): Promise<string[]> {
  requirePersonalSession("two-factor settings");
  await stepUpPassword(input.password);
  await stepUpCode(input.code);
  const res = await requireAuth().api.generateBackupCodes({
    body: { password: input.password },
    headers: await authHeaders(),
  });
  return res.backupCodes;
}
