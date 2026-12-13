export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
export const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export const SESSION_COOKIE_NAME = "deplo.session_token";

export const SECURE_COOKIE_PREFIX = "__Secure-";

export function sessionCookieNames(): [string, string] {
  return [SESSION_COOKIE_NAME, `${SECURE_COOKIE_PREFIX}${SESSION_COOKIE_NAME}`];
}

export const TWO_FACTOR_COOKIE_NAME = "deplo.two_factor";

// The pending sign-in cookie Better Auth itself verifies: its own name first, the twin only over http.
export function pickTwoFactorCookie(
  get: (name: string) => string | undefined,
  secureCookies: boolean,
  https: boolean,
): string | null {
  const secure = `${SECURE_COOKIE_PREFIX}${TWO_FACTOR_COOKIE_NAME}`;
  const [name, twin] = secureCookies
    ? [secure, TWO_FACTOR_COOKIE_NAME]
    : [TWO_FACTOR_COOKIE_NAME, secure];
  return get(name) || (https ? null : get(twin) || null);
}
