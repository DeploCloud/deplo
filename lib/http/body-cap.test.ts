import { test } from "node:test";
import assert from "node:assert/strict";

import { capRequestBody, readJsonCapped, readTextCapped } from "./body-cap";

const post = (body: string, headers: Record<string, string> = {}) =>
  new Request("http://x/hook", { method: "POST", body, headers });

test("a declared oversize body is refused before it is read", async () => {
  const res = await capRequestBody(
    post("x", { "content-length": "9999999" }),
    1024,
  );
  assert.ok(res instanceof Response);
  assert.equal(res.status, 413);
});

test("an undeclared body is cut off at the cap, a small one passes", async () => {
  const big = await readTextCapped(post("a".repeat(2048)), 1024);
  assert.ok(big instanceof Response);
  assert.equal(big.status, 413);
  const small = await readTextCapped(post("hello"), 1024);
  assert.equal(small, "hello");
});

test("the capped request still parses, and carries no piped body", async () => {
  const original = post(JSON.stringify({ token: "t" }));
  const capped = await capRequestBody(original, 1024);
  assert.ok(capped instanceof Request);
  assert.notEqual(capped, original);
  assert.deepEqual(await capped.json(), { token: "t" });
});

test("the capped request still hears the caller hang up", async () => {
  const hangUp = new AbortController();
  const original = new Request("http://x/mcp", {
    method: "POST",
    body: "{}",
    signal: hangUp.signal,
  });
  const capped = await capRequestBody(original, 1024);
  assert.ok(capped instanceof Request);
  hangUp.abort();
  assert.equal(capped.signal.aborted, true);
});

test("a JSON body is parsed under the cap and refused over it", async () => {
  assert.deepEqual(await readJsonCapped(post('{"a":1}'), 1024), { a: 1 });
  const big = await readJsonCapped(
    post(JSON.stringify("a".repeat(2048))),
    1024,
  );
  assert.ok(big instanceof Response);
  assert.equal(big.status, 413);
  await assert.rejects(readJsonCapped(post("{"), 1024), SyntaxError);
});
