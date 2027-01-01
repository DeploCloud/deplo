import assert from "node:assert/strict";
import { test } from "node:test";

import { FETCH_LIMITS } from "@deplocloud/sdk/manifest";

import type { fetchPublic } from "../../outbound-url";
import { netFetch } from "./net-fetch";

const url = "https://hooks.example/x";
const answering = (res: () => Response) => {
  const sent: { init: RequestInit; opts: unknown }[] = [];
  const send: typeof fetchPublic = async (_, init = {}, opts) => {
    sent.push({ init, opts });
    return res();
  };
  return { sent, send };
};
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e) => e.code,
  );

test("an answer comes back as text, a redirect as it is", async () => {
  const { sent, send } = answering(
    () =>
      new Response("été", {
        status: 302,
        headers: { Location: "https://elsewhere.example/" },
      }),
  );
  const r = await netFetch(
    { url, method: "POST", headers: { "x-a": "1" }, body: "{}" },
    { privateToo: true },
    send,
  );
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, "https://elsewhere.example/");
  assert.equal(r.body, "été");
  assert.equal(r.truncated, false);
  assert.equal(sent[0].init.redirect, "manual");
  assert.deepEqual(sent[0].opts, { privateToo: true });
});

test("a header the server repeats comes back joined, cookies included", async () => {
  const { send } = answering(
    () =>
      new Response("", {
        headers: [
          ["set-cookie", "a=1"],
          ["set-cookie", "b=2"],
          ["x-a", "1"],
          ["x-a", "2"],
        ],
      }),
  );
  const { headers } = await netFetch({ url }, { privateToo: false }, send);
  assert.equal(headers["set-cookie"], "a=1, b=2");
  assert.equal(headers["x-a"], "1, 2");
});

test("a body past 1 MB is cut, whatever the server goes on sending", async () => {
  let cancelled = false;
  const { send } = answering(
    () =>
      new Response(
        new ReadableStream({
          pull: (c) => c.enqueue(new Uint8Array(64 * 1024).fill(97)),
          cancel: () => {
            cancelled = true;
          },
        }),
      ),
  );
  const r = await netFetch({ url }, { privateToo: false }, send);
  assert.equal(r.body.length, FETCH_LIMITS.responseBytes);
  assert.equal(r.truncated, true);
  assert.equal(cancelled, true);
});

test("a failed request answers a fixed code, an internal address FORBIDDEN", async () => {
  const opts = { privateToo: false };
  assert.equal(await code(netFetch({ url, body: "x" }, opts)), "BAD_INPUT");
  assert.equal(
    await code(netFetch({ url: "https://127.0.0.1:9443/" }, opts)),
    "FORBIDDEN",
  );
  const failing = (e: Error) => async () => {
    throw e;
  };
  const cause = Object.assign(new Error("x"), { code: "ECONNREFUSED" });
  await assert.rejects(
    netFetch({ url }, opts, failing(new TypeError("failed", { cause }))),
    /The request failed: ECONNREFUSED/,
  );
  assert.equal(
    await code(
      netFetch(
        { url },
        opts,
        failing(new DOMException("late", "TimeoutError")),
      ),
    ),
    "TIMEOUT",
  );
});

test("a request waits as long as it says", async () => {
  const hangs = ((_url: string, init: RequestInit) =>
    new Promise((_, fail) =>
      init.signal!.addEventListener("abort", () => fail(init.signal!.reason)),
    )) as unknown as typeof fetchPublic;
  const began = Date.now();
  assert.equal(
    await code(netFetch({ url, timeoutMs: 500 }, { privateToo: false }, hangs)),
    "TIMEOUT",
  );
  assert.ok(Date.now() - began < 4_000);
});
