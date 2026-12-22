import { test } from "node:test";
import assert from "node:assert/strict";

import { PROTOCOL_VERSION } from "@deplocloud/sdk/ui";

import { asCall, asNavigate, connectPort, pageError } from "./shell-protocol";

const frame = {} as Window;
const { port1 } = new MessageChannel();
const connect = { type: "deplo.connect", v: PROTOCOL_VERSION };
const event = (over: Partial<MessageEvent>) =>
  ({ source: frame, data: connect, ports: [port1], ...over }) as MessageEvent;

test("the Shell takes a connect only from its own frame, in its protocol version", () => {
  assert.equal(connectPort(event({}), frame), port1);
  assert.equal(connectPort(event({ source: {} as Window }), frame), null);
  assert.equal(connectPort(event({}), null), null);
  assert.equal(
    connectPort(
      event({ data: { ...connect, v: PROTOCOL_VERSION + 1 } }),
      frame,
    ),
    null,
  );
  assert.equal(connectPort(event({ data: { type: "init" } }), frame), null);
  assert.equal(connectPort(event({ data: "deplo.connect" }), frame), null);
  assert.equal(connectPort(event({ ports: [] }), frame), null);
  assert.equal(connectPort(event({ ports: [port1, port1] }), frame), null);
  port1.close();
});

test("a call is read field by field, and anything else is dropped", () => {
  assert.deepEqual(asCall({ type: "call", id: 1, fn: "debug.run" }), {
    type: "call",
    id: 1,
    fn: "debug.run",
    input: {},
  });
  assert.deepEqual(
    asCall({ type: "call", id: 2, fn: "a", input: [1], extra: true }),
    { type: "call", id: 2, fn: "a", input: [1] },
  );
  for (const bad of [
    null,
    "call",
    { type: "result", id: 1, fn: "a" },
    { type: "call", id: "1", fn: "a" },
    { type: "call", id: 1.5, fn: "a" },
    { type: "call", id: 1, fn: "" },
    { type: "call", id: 1, fn: 7 },
    { type: "call", id: 1, fn: "x".repeat(201) },
  ])
    assert.equal(asCall(bad), null, JSON.stringify(bad));
});

test("an answer reaches the page only with one of the SDK's codes", () => {
  assert.deepEqual(pageError({ code: "FORBIDDEN", message: "no" }), {
    code: "FORBIDDEN",
    message: "no",
  });
  assert.deepEqual(pageError({ code: "EXPIRED", message: "x" }), {
    code: "INTERNAL",
    message: "x",
  });
  assert.deepEqual(pageError(undefined), {
    code: "INTERNAL",
    message: "INTERNAL",
  });
});

test("a page navigates only to one the extension has", () => {
  const pages = [{ path: "/" }, { path: "/checks" }];
  const go = (data: unknown) => asNavigate(data, pages)?.path;
  assert.equal(go({ type: "navigate", path: "/checks" }), "/checks");
  for (const data of [
    { type: "navigate", path: "/other" },
    { type: "navigate", path: "https://evil.example" },
    { type: "call", path: "/checks" },
    null,
  ])
    assert.equal(go(data), undefined);
});
