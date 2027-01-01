import "server-only";

import { createTranslator } from "next-intl";

import type {
  ActivityParamValue,
  StoredActivityParams,
} from "../types/activity";
import { messagesFor, type Messages } from "./catalog";
import { DEFAULT_LOCALE, type Locale } from "./locales";
import { roleText } from "./role-text";
import {
  UserError,
  translateError,
  type ErrorKey,
  type ErrorParams,
} from "./user-error";

type Translator = ReturnType<typeof createTranslator<Messages, "activity">>;
export type ActivityKey = Parameters<Translator>[0];

// A quoted UserError keeps its key, so it reads in the reader's language too.
export type ActivityParams = Record<string, string | number | Date | UserError>;

// A param written in the language being rendered (a list) is kept as its English.
function storedErrorParams(
  params: ErrorParams = {},
): Record<string, string | number | Date> {
  return Object.fromEntries(
    Object.entries(params).map(([k, v]) => [
      k,
      typeof v === "function" ? v(DEFAULT_LOCALE) : v,
    ]),
  );
}

// The params a timeline links: the App's or database's name.
const MENTION_PARAMS = ["app", "database"] as const;

/** The App or database an entry is about, for a message with a `kind` branch. */
export const namedTarget = (
  kind: "app" | "database",
  name: string,
): ActivityParams =>
  kind === "database" ? { kind, database: name } : { kind, app: name };

export class ActivityText {
  readonly params: StoredActivityParams;
  readonly english: string;
  constructor(
    readonly key: ActivityKey,
    params: ActivityParams = {},
  ) {
    this.params = Object.fromEntries(
      Object.entries(params).map(([k, v]) => [
        k,
        v instanceof UserError
          ? { error: v.key, params: storedErrorParams(v.params) }
          : v,
      ]),
    );
    this.english = translateActivity(DEFAULT_LOCALE, key, this.params);
  }
}

export function activityText(
  key: ActivityKey,
  params?: ActivityParams,
): ActivityText {
  return new ActivityText(key, params);
}

// Keyed by the filled messages, so a new brand name gets a translator of its own.
const translators = new WeakMap<Messages, Translator>();

function translator(locale: Locale): Translator {
  const messages = messagesFor(locale);
  let t = translators.get(messages);
  if (!t) {
    t = createTranslator({
      locale,
      messages,
      namespace: "activity",
      onError: (e) => {
        throw e;
      },
    });
    translators.set(messages, t);
  }
  return t;
}

export function translateActivity(
  locale: Locale,
  key: ActivityKey,
  params: StoredActivityParams = {},
): string {
  const values = Object.fromEntries(
    Object.entries(params).map(([k, v]: [string, ActivityParamValue]) => [
      k,
      typeof v === "object" && !(v instanceof Date)
        ? translateError(locale, v.error as ErrorKey, v.params)
        : typeof v === "string" &&
            (k === "role" || (k === "name" && key.startsWith("roles.")))
          ? roleText(locale, "name", v)
          : v,
    ]),
  );
  return translator(locale)(key, values as never);
}

function isActivityKey(key: string): key is ActivityKey {
  let node: unknown = messagesFor(DEFAULT_LOCALE).activity;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string";
}

// A private-use character no name contains: it marks where the name lands in the sentence.
const MARK = "\uE000";

/** The sentence in `locale`, and where its App or database name starts, for the link. */
export function localizeActivityText(
  locale: Locale,
  key: string,
  params: StoredActivityParams,
): { message: string; mentionAt: number | null } | null {
  if (!isActivityKey(key)) return null;
  try {
    const message = translateActivity(locale, key, params);
    const name = MENTION_PARAMS.find((p) => typeof params[p] === "string");
    if (!name) return { message, mentionAt: null };
    const marked = translateActivity(locale, key, { ...params, [name]: MARK });
    const at = marked.indexOf(MARK);
    return { message, mentionAt: at < 0 ? null : at };
  } catch {
    return null;
  }
}
