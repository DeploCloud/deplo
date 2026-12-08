import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import { DEFAULT_LOCALE, type Locale } from "./locales";

// The language a panel request asked for; anything else (API token, MCP, a background job) reads English.
const STORE_KEY = Symbol.for("deplo.request-locale.als");
const g = globalThis as unknown as { [STORE_KEY]?: AsyncLocalStorage<Locale> };
const store: AsyncLocalStorage<Locale> = (g[STORE_KEY] ??=
  new AsyncLocalStorage<Locale>());

export function runWithLocale<T>(locale: Locale, fn: () => T): T {
  return store.run(locale, fn);
}

export function currentLocale(): Locale {
  return store.getStore() ?? DEFAULT_LOCALE;
}
