import "server-only";

import { createTranslator } from "next-intl";

import { messagesFor, type Messages } from "./catalog";
import { DEFAULT_LOCALE, type Locale } from "./locales";
import { currentLocale } from "./request-locale";

type Translator = ReturnType<typeof createTranslator<Messages, "errors">>;
export type ErrorKey = Parameters<Translator>[0];
// A function value is copy of its own, written in the language being rendered (a list, a label).
export type ErrorParams = Record<
  string,
  string | number | Date | ((locale: Locale) => string)
>;

// Keyed by the filled messages, so a new brand name gets a translator of its own.
const translators = new WeakMap<Messages, Translator>();

export function translateError(
  locale: Locale,
  key: ErrorKey,
  params?: ErrorParams,
): string {
  const messages = messagesFor(locale);
  let t = translators.get(messages);
  if (!t) {
    t = createTranslator({
      locale,
      messages,
      namespace: "errors",
    });
    translators.set(messages, t);
  }
  const values =
    params &&
    Object.fromEntries(
      Object.entries(params).map(([k, v]) => [
        k,
        typeof v === "function" ? v(locale) : v,
      ]),
    );
  return t(key, values as never);
}

// `message` stays English: logs, errorCode() and every API client read what they always read.
export class UserError extends Error {
  readonly localized: string;
  constructor(
    readonly key: ErrorKey,
    readonly params?: ErrorParams,
  ) {
    super(translateError(DEFAULT_LOCALE, key, params));
    this.name = "UserError";
    this.localized = translateError(currentLocale(), key, params);
  }
}

export function userError(key: ErrorKey, params?: ErrorParams): UserError {
  return new UserError(key, params);
}

// Another error quoted inside a message: a UserError reads in the reader's language, the rest as it is.
export function errorParam(e: unknown): string | ((locale: Locale) => string) {
  if (e instanceof UserError)
    return (locale) => translateError(locale, e.key, e.params);
  return e instanceof Error ? e.message : String(e);
}
