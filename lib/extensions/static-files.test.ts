import { test } from "node:test";
import assert from "node:assert/strict";

import { checkStaticFiles } from "./static-files";

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(
    parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p)] : p)),
  );
const check = (files: Record<string, Uint8Array>) =>
  checkStaticFiles(new Map(Object.entries(files)));

const GOOD = {
  "static/a.png": bytes([0x89], "PNG\r\n", [0x1a, 0x0a, 0, 0]),
  "static/b.jpg": bytes([0xff, 0xd8, 0xff, 0xe0]),
  "static/c.JPEG": bytes([0xff, 0xd8, 0xff, 0xdb]),
  "static/d.webp": bytes("RIFF", [1, 2, 3, 4], "WEBPVP8 "),
  "static/e.woff2": bytes("wOF2", [0, 1]),
  "static/f.json": bytes('{"a":1}'),
  "static/g.svg": bytes(
    "\uFEFF<?xml version='1.0'?>\n<!-- logo -->\n<svg xmlns='http://www.w3.org/2000/svg'/>",
  ),
  "static/icons/h.svg": bytes("<svg viewBox='0 0 1 1'></svg>"),
  "dist/index.mjs": bytes("export {}"),
  "worker/x.gif": bytes("not checked outside static/"),
};

test("static/ takes the seven types when their bytes match their name", () => {
  assert.equal(check(GOOD), null);
});

test("any other type in static/ is refused by name", () => {
  for (const [path, type] of [
    ["static/x.gif", "gif"],
    ["static/x.html", "html"],
    ["static/x.svg.js", "js"],
    ["static/README", ""],
    ["static/.svg", ""],
  ])
    assert.deepEqual(check({ ...GOOD, [path]: bytes("x") }), {
      path,
      problem: "type",
      type,
    });
});

test("a file whose bytes are not its type is refused by content", () => {
  for (const [path, body] of [
    ["static/x.png", bytes("<svg/>")],
    ["static/x.jpg", bytes([0x89], "PNG")],
    ["static/x.webp", bytes("RIFF0000WAVE")],
    ["static/x.woff2", bytes("wOFF")],
    ["static/x.json", bytes("{not json")],
    ["static/x.json", bytes([0xff, 0xfe])],
    ["static/x.svg", bytes("<html><svg/></html>")],
    ["static/x.svg", bytes("<script>alert(1)</script>")],
    ["static/x.svg", bytes("<!-- never closed <svg/>")],
    ["static/x.svg", bytes("<!--".repeat(20_000))],
  ] as const)
    assert.equal(check({ [path]: body })?.problem, "content", path);
});
