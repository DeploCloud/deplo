import "server-only";

import { BUILTIN_ROLE_KEYS, ROLE_DEFAULTS } from "../membership-shared";
import type { Role } from "../types/identity";
import { LOCALES, type Locale } from "./locales";
import { translateError } from "./user-error";

type Field = "name" | "description";

/** A default role is stored in English and read in the reader's language; one a team renamed stays as written. */
export function roleText(locale: Locale, field: Field, text: string): string {
  const key = BUILTIN_ROLE_KEYS.find((k) => ROLE_DEFAULTS[k][field] === text);
  return key
    ? translateError(locale, `members.roles.defaults.${key}.${field}`)
    : text;
}

/** What a form sends back for a default role: its untouched text, in any language, is stored in English again. */
export function storedRoleText(key: Role, field: Field, text: string): string {
  const untouched = LOCALES.some(
    (l) => translateError(l, `members.roles.defaults.${key}.${field}`) === text,
  );
  return untouched ? ROLE_DEFAULTS[key][field] : text;
}
