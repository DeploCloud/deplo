import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { probe } from "./connection-probe";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const token = (id: string, over = {}) => ({
  id,
  mcp: true,
  expired: false,
  ...over,
});
function answer(apiTokens: unknown[]) {
  globalThis.fetch = (async () =>
    Response.json({ data: { apiTokens } })) as typeof fetch;
}

test("an agent approved again is a new connection, with the count unchanged", async () => {
  answer([token("tok_old"), token("tok_elsewhere")]);
  assert.equal(await probe("web", null, ["tok_old", "tok_elsewhere"]), false);
  answer([token("tok_new"), token("tok_elsewhere")]);
  assert.equal(await probe("web", null, ["tok_old", "tok_elsewhere"]), true);
});

test("a token that is not an agent, or has expired, is not a connection", async () => {
  answer([
    token("tok_ci", { mcp: false }),
    token("tok_gone", { expired: true }),
  ]);
  assert.equal(await probe("web", null, []), false);
});
