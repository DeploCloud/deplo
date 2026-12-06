import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  __resetDnsLookupForTest,
  __setDnsLookupForTest,
} from "../../outbound-url";
import { call } from "./api-client";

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
