import "server-only";

import { activityVariants, keyActivity } from "./activity-match";
import { messagesFor, type Messages } from "./catalog";
import { DEFAULT_LOCALE, type Locale } from "./locales";
import { roleText } from "./role-text";
import { translateError, UserError, type ErrorKey } from "./user-error";

type Variants = ReturnType<typeof activityVariants>;

// Keyed by the filled messages, so a new brand name gets patterns of its own.
const known = new WeakMap<Messages, Variants>();

function variants(): Variants {
  const messages = messagesFor(DEFAULT_LOCALE);
  let found = known.get(messages);
  if (!found) {
    const errors = new Map<string, string>();
    const walk = (node: unknown, path: string) => {
      if (typeof node === "string") errors.set(path, node);
      else
        for (const [k, v] of Object.entries(node as object))
          walk(v, path ? `${path}.${k}` : k);
    };
    walk(messages.errors, "");
    found = activityVariants(errors);
    known.set(messages, found);
  }
  return found;
}

/** The error whose English is `text`, for a record that keeps only the English; null for a text no message writes. */
export function keyErrorText(text: string): UserError | null {
  const m = keyActivity(variants(), text, undefined, (key, params) =>
    translateError(DEFAULT_LOCALE, key as ErrorKey, params as never),
  );
  if (!m) return null;
  const { error, role, ...params } = m.params as Record<
    string,
    string | number
  >;
  return new UserError(m.key as ErrorKey, {
    ...params,
    ...(role !== undefined && {
      role: (locale: Locale) => roleText(locale, "name", String(role)),
    }),
    ...(error !== undefined && {
      error: (locale: Locale) => localizeReason(locale, String(error)),
    }),
  });
}

// Inside another sentence a message goes without its full stop, which is put back to find it.
function localizeReason(locale: Locale, text: string): string {
  const full = localizeErrorText(locale, `${text}.`);
  return full === `${text}.`
    ? localizeErrorText(locale, text)
    : full.replace(/\.$/, "");
}

/** A recorded English error in `locale`, one line at a time when it is not one message; what is not ours stays. */
export function localizeErrorText(locale: Locale, text: string): string {
  if (locale === DEFAULT_LOCALE) return text;
  const split = text.split("\n");
  // Lines that are each a message come first: a name in one of them could swallow the next.
  if (split.length > 1) {
    const each = split.map(keyErrorText);
    if (each.every((e) => e !== null))
      return each
        .map((e) => translateError(locale, e.key, e.params))
        .join("\n");
  }
  const whole = keyErrorText(text);
  if (whole) return translateError(locale, whole.key, whole.params);
  return split.length > 1
    ? split.map((line) => localizeErrorText(locale, line)).join("\n")
    : text;
}
