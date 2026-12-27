import { test } from "node:test";
import assert from "node:assert/strict";

import { stopPushHere } from "./pwa";

function withServiceWorker(getRegistration: () => Promise<unknown>) {
  const real = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { serviceWorker: { getRegistration } },
  });
  return () => {
    if (real) Object.defineProperty(globalThis, "navigator", real);
    else delete (globalThis as { navigator?: unknown }).navigator;
  };
}

const settled = () => new Promise((r) => setImmediate(r));

test("signing out drops this browser's push subscription, without waiting", async (t) => {
  let dropped = 0;
  t.after(
    withServiceWorker(async () => ({
      pushManager: {
        getSubscription: async () => ({ unsubscribe: async () => ++dropped }),
      },
    })),
  );
  assert.equal(stopPushHere(), undefined);
  await settled();
  assert.equal(dropped, 1);
});

test("a browser that never answers, refuses or has no push never holds sign-out", async (t) => {
  for (const answer of [
    () => new Promise(() => {}),
    () => Promise.reject(new Error("refused")),
    async () => undefined,
    async () => ({}),
  ]) {
    const restore = withServiceWorker(answer);
    t.after(restore);
    assert.doesNotThrow(stopPushHere);
    await settled();
    restore();
  }
});
