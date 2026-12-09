export const USERNAME_MIN = 3;
export const USERNAME_MAX = 16;
const VALID = /^[a-z0-9_-]+$/;

export function normalizeUsername(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function usernameProblem(
  username: string,
): "tooShort" | "tooLong" | "invalid" | null {
  if (username.length < USERNAME_MIN) return "tooShort";
  if (username.length > USERNAME_MAX) return "tooLong";
  if (!VALID.test(username)) return "invalid";
  return null;
}

// The panel's own hint; the server refuses with assertValidUsername (lib/auth/credential-rules.ts).
export function validateUsername(username: string): string | null {
  switch (usernameProblem(username)) {
    case "tooShort":
      return `Username must be at least ${USERNAME_MIN} characters`;
    case "tooLong":
      return `Username must be at most ${USERNAME_MAX} characters`;
    case "invalid":
      return "Username may only contain lowercase letters, numbers, - and _";
    default:
      return null;
  }
}

export function uniqueUsername(seed: string, taken: Set<string>): string {
  let base = normalizeUsername(seed).slice(0, USERNAME_MAX);
  if (base.length < USERNAME_MIN) base = `user-${base}`.slice(0, USERNAME_MAX);
  if (base.length < USERNAME_MIN) base = "user";
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) {
    const suffix = `-${i}`;
    const candidate = base.slice(0, USERNAME_MAX - suffix.length) + suffix;
    if (!taken.has(candidate)) return candidate;
  }
}
