import { test } from "node:test";
import assert from "node:assert/strict";

import { MAX_DOWNLOAD_BYTES, PROTOCOL_VERSION } from "@deplocloud/sdk/ui";

import {
  asCall,
  asDownload,
  asDropdown,
  asNavigate,
  asOpen,
  connectPort,
  frameSrc,
  oncePerGesture,
  pageError,
  pageQuery,
} from "./shell-protocol";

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

test("a dropdown is read field by field, and a malformed one is dropped", () => {
  const rect = { x: 1, y: 2, width: 3, height: 4 };
  const good = {
    type: "dropdown",
    id: 1,
    options: [
      { label: "Web" },
      { label: "Demo", disabled: true, group: "Off" },
    ],
    selected: 1,
    label: "App",
    rect,
  };
  assert.deepEqual(asDropdown(good), good);
  assert.deepEqual(
    asDropdown({
      ...good,
      options: [{ label: 7, disabled: "yes", html: "<b>" }, null],
      selected: 9,
      label: undefined,
      rect: { ...rect, z: 1 },
    }),
    {
      ...good,
      options: [{ label: "" }, { label: "" }],
      selected: -1,
      label: "",
    },
  );
  for (const bad of [
    null,
    { ...good, type: "call" },
    { ...good, id: "1" },
    { ...good, selected: undefined },
    { ...good, options: [] },
    { ...good, options: "Web" },
    { ...good, options: Array(1001).fill({ label: "a" }) },
    { ...good, rect: undefined },
    { ...good, rect: { ...rect, width: Infinity } },
  ])
    assert.equal(asDropdown(bad), null);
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

test("a page gets the query of the address as text, one value a name", () => {
  assert.deepEqual(
    pageQuery({ id: "c_1", tag: ["a", "b"], none: undefined, empty: "" }),
    { id: "c_1", tag: "b", empty: "" },
  );
  assert.deepEqual(pageQuery({}), {});
});

test("a page opens only a page of the panel", () => {
  const open = (path: unknown) =>
    asOpen({ type: "open", path }, "https://deplo.test");
  assert.equal(open("/settings"), "/settings");
  assert.equal(
    open("/extensions/hosting/customers?id=c_1#top"),
    "/extensions/hosting/customers?id=c_1#top",
  );
  assert.equal(open("/apps/../settings"), "/settings");
  for (const bad of [
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "/\t/evil.example",
    "/.//evil.example",
    "javascript:alert(1)",
    "data:text/html,x",
    "settings",
    "",
    " /settings",
    "/api/auth/callback",
    "/x/../api/health",
    "/api",
    7,
    null,
  ])
    assert.equal(open(bad), null, JSON.stringify(bad));
  assert.equal(
    asOpen({ type: "navigate", path: "/settings" }, "https://d.t"),
    null,
  );
  assert.equal(asOpen(null, "https://d.t"), null);
});

test("a page saves only a text file of the three types, under the cap", () => {
  const file = { name: "customer.json", type: "application/json", text: "{}" };
  const save = (over: object) =>
    asDownload({ type: "download", file: { ...file, ...over } });
  assert.deepEqual(save({}), file);
  assert.equal(save({ text: "a".repeat(MAX_DOWNLOAD_BYTES) })?.name, file.name);
  for (const bad of [
    { type: "text/html" },
    { type: "image/svg+xml" },
    { type: "text/plain;charset=utf-8" },
    { type: undefined },
    { text: "a".repeat(MAX_DOWNLOAD_BYTES + 1) },
    // Under the cap in characters, over it in bytes.
    { text: "\u20ac".repeat(MAX_DOWNLOAD_BYTES / 2) },
    { text: 7 },
    { name: "../customer.json" },
    { name: "a\\b.json" },
    { name: "a\nb.json" },
    { name: "" },
    { name: "a".repeat(201) },
  ])
    assert.equal(save(bad), null, JSON.stringify(bad).slice(0, 60));
  assert.equal(asDownload({ type: "open", file }), null);
  assert.equal(asDownload({ type: "download" }), null);
  assert.equal(asDownload(null), null);
});

test("a file whose name does not end as its type does is not saved", () => {
  const name = (n: string, type: string) =>
    asDownload({ type: "download", file: { name: n, type, text: "" } })?.name;
  assert.equal(name("proof.txt", "text/plain"), "proof.txt");
  assert.equal(name("Proof.TXT", "text/plain"), "Proof.TXT");
  assert.equal(name("usage.csv", "text/csv"), "usage.csv");
  assert.equal(name("page.html", "text/plain"), undefined);
  assert.equal(name("run.bat", "text/csv"), undefined);
  // A right-to-left mark would show another ending than the real one.
  assert.equal(name("a\u202etxt.json", "application/json"), undefined);
});

test("one gesture on the page lets one request through, and none lets none", () => {
  let clock = 1_000_000;
  const pass = oncePerGesture(() => clock);
  assert.equal(pass(false), false);
  assert.equal(pass(true), true);
  // The same click is still "active" for the browser.
  assert.equal(pass(true), false);
  clock += 4_999;
  assert.equal(pass(true), false);
  clock += 1;
  assert.equal(pass(false), false);
  assert.equal(pass(true), true);
});

test("a page is asked for in the panel's light or dark, before its own route", () => {
  assert.equal(frameSrc("/ui/1.0.0", "dark"), "/ui/1.0.0?mode=dark");
  assert.equal(frameSrc("/ui/1.0.0#/a", "light"), "/ui/1.0.0?mode=light#/a");
});
