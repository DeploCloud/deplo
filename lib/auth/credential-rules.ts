import "server-only";

import { translateError, UserError } from "../i18n/user-error";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  passwordRuleStatus,
} from "../password-policy";
import { USERNAME_MAX, USERNAME_MIN, usernameProblem } from "../username";

// A refusal the setup wizard pins on its password field.
export class PasswordError extends UserError {
  readonly field = "password" as const;
}

export function passwordPolicyError(password: string): PasswordError | null {
  if (password.length > PASSWORD_MAX_LENGTH)
    return new PasswordError("account.password.tooLong", {
      max: PASSWORD_MAX_LENGTH,
    });
  const missing = passwordRuleStatus(password)
    .filter((rule) => !rule.met)
    .map((rule) => rule.id);
  if (missing.length === 0) return null;
  return new PasswordError("account.password.missing", {
    missing: (locale) =>
      missing
        .map((id) =>
          translateError(locale, `account.password.rules.${id}`, {
            min: PASSWORD_MIN_LENGTH,
          }),
        )
        .join(", "),
  });
}

export function assertPasswordPolicy(password: string): void {
  const error = passwordPolicyError(password);
  if (error) throw error;
}

export function assertValidUsername(username: string): void {
  const problem = usernameProblem(username);
  if (problem)
    throw new UserError(`account.username.${problem}`, {
      min: USERNAME_MIN,
      max: USERNAME_MAX,
    });
}
