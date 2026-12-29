import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("the panel outlasts the 90 s its proxy keeps an idle connection", () => {
  const ms = /^ENV KEEP_ALIVE_TIMEOUT=(\d+)$/m.exec(
    readFileSync("Dockerfile", "utf8"),
  )?.[1];
  assert.ok(Number(ms) > 90_000, `KEEP_ALIVE_TIMEOUT is ${ms}`);
});
