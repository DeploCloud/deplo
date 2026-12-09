import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  __resetDnsLookupForTest,
  __setDnsLookupForTest,
  publicOnlyDispatcher,
} from "../../outbound-url";
import { call, fetchRaw } from "./api-client";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  __resetDnsLookupForTest();
});

const cred = {
  provider: "gitea" as const,
  baseUrl: "https://git.acme.com",
  username: "ada",
  token: "t",
};

test("a git host that now resolves inside is refused before the request", async () => {
  let fetched = 0;
  globalThis.fetch = async () => (fetched++, new Response("[]"));
  __setDnsLookupForTest(async () => [{ address: "169.254.169.254" }]);
  await assert.rejects(
    () => call(cred, "/api/v1/user/repos", { auth: {} }),
    /private or internal/,
  );
  assert.equal(fetched, 0);

  await call({ ...cred, allowPrivate: true }, "/api/v1/user/repos", {
    auth: {},
  });
  assert.equal(
    fetched,
    1,
    "an instance admin's private connection still reaches it",
  );
});

test("a raw file read takes the same address check and dials only a public address", async () => {
  const inits: RequestInit[] = [];
  globalThis.fetch = async (_url, init) => (
    inits.push(init ?? {}),
    new Response("x")
  );
  __setDnsLookupForTest(async () => [{ address: "10.0.0.7" }]);
  await assert.rejects(
    () => fetchRaw(cred, "/raw/README.md", {}),
    /private or internal/,
  );
  assert.equal(inits.length, 0);

  __setDnsLookupForTest(async () => [{ address: "93.184.216.34" }]);
  assert.equal(String(await fetchRaw(cred, "/raw/README.md", {})), "x");
  assert.equal(
    (inits[0] as { dispatcher?: unknown }).dispatcher,
    publicOnlyDispatcher,
  );
  await fetchRaw({ ...cred, allowPrivate: true }, "/raw/README.md", {});
  assert.equal((inits[1] as { dispatcher?: unknown }).dispatcher, undefined);
});
