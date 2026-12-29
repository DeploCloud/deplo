import "server-only";

import { eq, inArray, sql } from "drizzle-orm";
import { createTranslator } from "next-intl";

import { getDb } from "../db/client";
import { users } from "../db/schema/control-plane/identity";
import { instanceDefaultLocale } from "../data/instance-settings/settings-store";
import { messagesFor, type Messages } from "../i18n/catalog";
import { DEFAULT_LOCALE, asLocale, type Locale } from "../i18n/locales";

type Translator = ReturnType<typeof createTranslator<Messages, "notify">>;
export type NotifyKey = Parameters<Translator>[0];
type Values = Record<string, string | number>;

// Keyed by the filled messages, so a new brand name gets a translator of its own.
const translators = new WeakMap<Messages, Translator>();

export function notifyText(
  locale: Locale,
  key: NotifyKey,
  values?: Values,
): string {
  const messages = messagesFor(locale);
  let t = translators.get(messages);
  if (!t) {
    t = createTranslator({
      locale,
      messages,
      namespace: "notify",
    });
    translators.set(messages, t);
  }
  return t(key, values as never);
}

interface AlertCopy {
  title: string;
  body: string;
}

// The English stays the alert's title and body; `text` writes it again in a recipient's language.
export interface Localized extends AlertCopy {
  text?: (locale: Locale) => AlertCopy;
}

export function localized(
  write: (
    t: (key: NotifyKey, values?: Values) => string,
    locale: Locale,
  ) => AlertCopy,
): Required<Localized> {
  const text = (locale: Locale) =>
    write((key, values) => notifyText(locale, key, values), locale);
  return { ...text(DEFAULT_LOCALE), text };
}

export function inLocale<T extends Localized>(msg: T, locale: Locale): T {
  return msg.text ? { ...msg, ...msg.text(locale) } : msg;
}

// ADR-0054: a person reads their own language, a team channel the instance's.
export async function instanceLocale(): Promise<Locale> {
  return instanceDefaultLocale().catch(() => DEFAULT_LOCALE);
}

export async function userLocales(ids: string[]): Promise<Map<string, Locale>> {
  const fallback = await instanceLocale();
  const rows = ids.length
    ? await getDb()
        .select({ id: users.id, locale: users.locale })
        .from(users)
        .where(inArray(users.id, ids))
    : [];
  const mine = new Map(rows.map((r) => [r.id, asLocale(r.locale)]));
  return new Map(ids.map((id) => [id, mine.get(id) ?? fallback]));
}

// An address that is nobody's account (a list, a shared inbox) reads the instance's language.
export async function emailLocale(address: string): Promise<Locale> {
  const [row] = await getDb()
    .select({ locale: users.locale })
    .from(users)
    .where(eq(sql`lower(${users.email})`, address.trim().toLowerCase()))
    .limit(1);
  return asLocale(row?.locale) ?? instanceLocale();
}
