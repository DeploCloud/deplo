import { test } from "node:test";
import assert from "node:assert/strict";

import { closeStreamSession } from "./stream-session";

test("closing a session sends a DELETE that outlives the page", async () => {
  const calls: [string, RequestInit | undefined][] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push([url, init]);
    return new Response(null, { status: 204 });
  }) as typeof fetch;

  closeStreamSession("/api/apps/prj_1/logs", "a b");

  assert.deepEqual(calls, [
    [
      "/api/apps/prj_1/logs?sessionId=a%20b",
      { method: "DELETE", keepalive: true },
    ],
  ]);
});
