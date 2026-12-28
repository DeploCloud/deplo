import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  __resetDnsLookupForTest,
  __setDnsLookupForTest,
  publicOnlyDispatcher,
} from "../../outbound-url";
import { userError } from "../../i18n/user-error";
import { isRefusal } from "../repo-access";
import { call, fetchRaw } from "./api-client";
import { nameTaken } from "./create-repo";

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

test("a refused token is a plain sentence, and a host's JSON error is read, not shown", async () => {
  __setDnsLookupForTest(async () => [{ address: "93.184.216.34" }]);
  const answer = (status: number, body: unknown) => {
    globalThis.fetch = async () =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
      });
    return call(cred, "/api/v1/user", { auth: {} }).then(
      () => "",
      (e: Error) => e.message,
    );
  };
  const refused = await answer(401, { message: "bad token", url: "x" });
  assert.match(refused, /refused this token \(401\)/);
  assert.ok(isRefusal(new Error(refused)));
  assert.match(
    await answer(403, { message: "needs read:user", url: "x" }),
    /failed \(403\): needs read:user$/,
  );
  assert.match(
    await answer(404, { type: "error", error: { message: "No such repo" } }),
    /failed \(404\): No such repo$/,
  );
  const taken = await answer(400, { message: { name: ["already taken"] } });
  assert.ok(nameTaken(new Error(taken)));
  assert.match(
    await answer(502, "Bad gateway"),
    /failed \(502\): Bad gateway$/,
  );
});

test("a git host that does not answer is named, and a refused address says why", async () => {
  __setDnsLookupForTest(async () => [{ address: "93.184.216.34" }]);
  globalThis.fetch = async () => {
    throw new TypeError("fetch failed", { cause: new Error("ECONNREFUSED") });
  };
  await assert.rejects(
    () => call(cred, "/api/v1/user/repos", { auth: {} }),
    (e: Error) =>
      /couldn't reach git\.acme\.com/.test(e.message) && !isRefusal(e),
  );
  globalThis.fetch = async () => {
    throw new TypeError("fetch failed", {
      cause: userError("integrations.git.repoInvalid"),
    });
  };
  await assert.rejects(
    () => call(cred, "/api/v1/user/repos", { auth: {} }),
    (e: Error) =>
      e.message === userError("integrations.git.repoInvalid").message,
  );
});
