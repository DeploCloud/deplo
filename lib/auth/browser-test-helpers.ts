import { AsyncLocalStorage } from "node:async_hooks";

import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { createRequestStoreForAPI } from "next/dist/server/async-storage/request-store";

import { withRequestCache } from "../request-cache";

// Outside a Next server these two are stand-ins that refuse to run, so give them a real store.
for (const storage of [workAsyncStorage, workUnitAsyncStorage]) {
  const real = new AsyncLocalStorage();
  Object.assign(storage, {
    run: real.run.bind(real),
    getStore: real.getStore.bind(real),
  });
}

export const BROWSER_IP = "203.0.113.7";
export const BROWSER_AGENT = "Mozilla/5.0 (test browser)";

/** One browser: each `visit` is a request with Next's own cookie store, and what it sets is sent on the next one. */
export function makeBrowser(
  origin = "https://deplo.example.com",
  ip = BROWSER_IP,
) {
  const jar = new Map<string, string>();
  const url = new URL(origin);
  const headers = () =>
    new Headers({
      host: url.host,
      "x-forwarded-proto": url.protocol.slice(0, -1),
      "x-forwarded-for": ip,
      "user-agent": BROWSER_AGENT,
      cookie: [...jar]
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join("; "),
    });
  async function visit<T>(fn: () => Promise<T>): Promise<T> {
    const store = createRequestStoreForAPI(
      { headers: headers() } as never,
      url as never,
      undefined as never,
      undefined,
      undefined as never,
      undefined,
    );
    try {
      return await workAsyncStorage.run({ route: "/test" } as never, () =>
        workUnitAsyncStorage.run(store, () => withRequestCache(fn)),
      );
    } finally {
      const now = store.mutableCookies.getAll();
      jar.clear();
      for (const c of now) if (c.value) jar.set(c.name, c.value);
    }
  }
  return { jar, headers, visit };
}
