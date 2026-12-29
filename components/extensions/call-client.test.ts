import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import { __resetServerConnectionForTests } from "@/lib/server-connection";
import { callFunction, fetchToken } from "./call-client";
import { pageError } from "./shell-protocol";

const realFetch = globalThis.fetch;
Object.defineProperty(globalThis, "location", {
  value: { pathname: "/acme/apps/web" },
  configurable: true,
});

afterEach(async () => {
  await __resetServerConnectionForTests();
  globalThis.fetch = realFetch;
});

/** Every call to the extension answers `answer`; the health check behind an unreachable server is fine. */
const answering = (answer: () => Response) => {
  globalThis.fetch = async (url) =>
    String(url) === "/api/health" ? new Response("ok") : answer();
};

const failure = (token: string | null = "ect1.x.y") =>
  callFunction("ext_1", "a.b", {}, async () => token).then(
    () => assert.fail("it should be refused"),
    pageError,
  );

test("a call the route refuses keeps its reason and a code that says why", async () => {
  answering(() => Response.json({ error: "In pausa." }, { status: 503 }));
  assert.deepEqual(await failure(), {
    code: "UNAVAILABLE",
    message: "In pausa.",
  });
  answering(() => Response.json({ error: "Too large" }, { status: 413 }));
  assert.deepEqual(await failure(), {
    code: "BAD_INPUT",
    message: "Too large",
  });
  answering(() => Response.json({ error: "Elsewhere" }, { status: 403 }));
  assert.equal((await failure()).code, "FORBIDDEN");
});

test("a server that is away is UNAVAILABLE, in the panel's own words", async () => {
  const away = /^Can’t reach the server/;
  answering(() => new Response("<h1>Bad Gateway</h1>", { status: 502 }));
  let e = await failure();
  assert.equal(e.code, "UNAVAILABLE");
  assert.match(e.message, away);
  answering(() => {
    throw new TypeError("Failed to fetch");
  });
  e = await failure();
  assert.equal(e.code, "UNAVAILABLE");
  assert.match(e.message, away);
});

test("access that cannot be renewed is FORBIDDEN, and with no token nothing is sent", async () => {
  answering(() =>
    Response.json(
      { ok: false, error: { code: "EXPIRED", message: "expired" } },
      { status: 401 },
    ),
  );
  assert.deepEqual(await failure(), {
    code: "FORBIDDEN",
    message: "Your access has expired. Reload the page.",
  });
  answering(() => assert.fail("no call without a token"));
  // No reason of its own: the row says the extension could not do it.
  assert.deepEqual(await failure(null), {
    code: "UNAVAILABLE",
    message: "UNAVAILABLE",
  });
});

test("the function's own error passes as it is", async () => {
  answering(() =>
    Response.json(
      { ok: false, error: { code: "CONFLICT", message: "taken" } },
      { status: 409 },
    ),
  );
  assert.deepEqual(await failure(), { code: "CONFLICT", message: "taken" });
});

test("a token answer cut off on the way is no token", async () => {
  answering(() => new Response('{"token":"ect1'));
  assert.deepEqual(await fetchToken("ext_1").catch(pageError), {
    code: "UNAVAILABLE",
    message: "UNAVAILABLE",
  });
});

test("a refused token says why the click did nothing", async () => {
  answering(() => Response.json({ error: "Team sospeso." }, { status: 403 }));
  assert.deepEqual(
    await callFunction(
      "ext_1",
      "a.b",
      {},
      async () => (await fetchToken("ext_1")).token,
    ).catch(pageError),
    { code: "FORBIDDEN", message: "Team sospeso." },
  );
});
