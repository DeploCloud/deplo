import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  gql,
  gqlAction,
  gqlSubscribe,
  GraphQLRequestError,
} from "./graphql-client";
import { serverNow } from "./http/server-clock";
import { clientText } from "./i18n/client-text";
import {
  ServerUnreachableError,
  __resetServerConnectionForTests,
  checkServerConnection,
  getServerConnectionSnapshot,
  resumeServerConnection,
} from "./server-connection";

const HTML_ERROR_PAGE =
  "<!DOCTYPE html>\n<html><head><title>502 Bad Gateway</title></head><body>Web server is down</body></html>";

const realFetch = globalThis.fetch;
let requested: string[] = [];

function stubFetch(
  handler: (url: string) => Promise<Response> | Response,
): void {
  requested = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : String(input);
    requested.push(url);
    if (url === "/api/health") return new Response("", { status: 502 });
    return handler(url);
  }) as typeof fetch;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

beforeEach(async () => {
  await __resetServerConnectionForTests();
});

afterEach(async () => {
  await __resetServerConnectionForTests();
  globalThis.fetch = realFetch;
});

test("an answer teaches the browser the panel's clock", async () => {
  const at = Date.now() - 5 * 60_000;
  stubFetch(
    () =>
      new Response('{"data":{}}', {
        headers: {
          "content-type": "application/json",
          date: new Date(at).toUTCString(),
        },
      }),
  );
  await gql("{ ok }");
  assert.ok(Math.abs(serverNow() - at) < 2_000);
});

test("a proxy's HTML error page never surfaces as a JSON parse error", async () => {
  stubFetch(
    () =>
      new Response(HTML_ERROR_PAGE, {
        status: 502,
        headers: { "content-type": "text/html" },
      }),
  );

  await assert.rejects(
    () => gql("{ me { id } }"),
    (e: unknown) => {
      assert.ok(e instanceof ServerUnreachableError, `got ${String(e)}`);
      assert.equal(e.message, clientText("serverUnreachable"));
      assert.doesNotMatch(e.message, /DOCTYPE|JSON|token/i);
      return true;
    },
  );
});

test("an HTML body with a 200 status is treated as an outage too", async () => {
  stubFetch(() => new Response(HTML_ERROR_PAGE, { status: 200 }));
  await assert.rejects(() => gql("{ me { id } }"), ServerUnreachableError);
});

test("a network-level failure carries the custom message", async () => {
  stubFetch(() => {
    throw new TypeError("Failed to fetch");
  });

  await assert.rejects(
    () => gql("{ me { id } }"),
    (e: unknown) =>
      e instanceof ServerUnreachableError &&
      e.message === clientText("serverUnreachable"),
  );
});

test("a failed request tells the connection guard, so the notification comes up", async () => {
  stubFetch(() => {
    throw new TypeError("Failed to fetch");
  });

  await assert.rejects(() => gql("{ me { id } }"), ServerUnreachableError);
  await checkServerConnection();
  assert.equal(getServerConnectionSnapshot(), "disconnected");
  assert.ok(
    requested.includes("/api/health"),
    "the guard must have pinged health",
  );
});

test("once paused, an interaction is refused without touching the network", async () => {
  stubFetch(() => jsonResponse({ data: { ok: true } }));
  await checkServerConnection();
  assert.equal(getServerConnectionSnapshot(), "disconnected");

  const before = requested.length;
  await assert.rejects(
    () => gql('mutation { redeploy(id: "prj_1") { id } }'),
    (e: unknown) =>
      e instanceof ServerUnreachableError &&
      e.message === clientText("serverUnreachable"),
  );
  assert.equal(requested.length, before, "no request may leave while paused");
});

test("gqlAction boxes the paused message for the toast call sites", async () => {
  stubFetch(() => new Response(HTML_ERROR_PAGE, { status: 504 }));

  const res = await gqlAction('mutation { deleteApp(id: "prj_1") }');
  assert.equal(res.ok, false);
  assert.equal(res.ok === false && res.error, clientText("serverUnreachable"));
});

test("a real GraphQL error still reaches the user verbatim", async () => {
  stubFetch(() =>
    jsonResponse({
      errors: [{ message: "You don't have permission to deploy" }],
    }),
  );

  await assert.rejects(
    () => gql('mutation { redeploy(id: "prj_1") { id } }'),
    (e: unknown) =>
      e instanceof GraphQLRequestError &&
      e.message === "You don't have permission to deploy",
  );
  assert.equal(
    getServerConnectionSnapshot(),
    "connected",
    "a server answer is not an outage",
  );
});

test("an aborted request stays an abort, not an outage", async () => {
  const controller = new AbortController();
  stubFetch(() => {
    controller.abort();
    throw new DOMException("The operation was aborted.", "AbortError");
  });

  await assert.rejects(
    () => gql("{ me { id } }", undefined, controller.signal),
    (e: unknown) => e instanceof DOMException && e.name === "AbortError",
  );
  assert.equal(getServerConnectionSnapshot(), "connected");
});

test("a successful query is untouched", async () => {
  stubFetch(() => jsonResponse({ data: { me: { id: "usr_1" } } }));
  const data = await gql<{ me: { id: string } }>("{ me { id } }");
  assert.deepEqual(data, { me: { id: "usr_1" } });
});

const next = (n: number) =>
  `event: next\ndata: ${JSON.stringify({ data: { n } })}\n\n`;

/** Reads a subscription until it has had `count` values, or 3 s pass. */
async function readLive(count: number): Promise<number[]> {
  const seen: number[] = [];
  const stop = gqlSubscribe<{ n: number }>(
    "subscription { n }",
    undefined,
    (data) => seen.push(data.n),
  );
  const until = Date.now() + 3_000;
  while (seen.length < count && Date.now() < until)
    await new Promise((r) => setTimeout(r, 20));
  stop();
  return seen;
}

test("a stream the server cut short is opened again", async () => {
  let opened = 0;
  stubFetch(() => new Response(next(++opened)));
  assert.deepEqual(await readLive(2), [1, 2]);
});

test("a stream the server completed stays closed", async () => {
  let opened = 0;
  stubFetch(() => new Response(`${next(++opened)}event: complete\n\n`));
  assert.deepEqual(await readLive(2), [1]);
});

test("a tab that stays open after an outage works again", async () => {
  stubFetch(() => jsonResponse({ data: { ok: true } }));
  await checkServerConnection();
  await assert.rejects(() => gql("{ ok }"), ServerUnreachableError);

  stubFetch(() => new Response(next(1)));
  const live = readLive(1);
  resumeServerConnection();
  assert.deepEqual(await live, [1], "live data comes back too");

  stubFetch(() => jsonResponse({ data: { ok: true } }));
  assert.deepEqual(await gql("{ ok }"), { ok: true });
});
