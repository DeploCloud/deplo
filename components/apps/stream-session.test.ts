import { test } from "node:test";
import assert from "node:assert/strict";

import {
  __resetServerConnectionForTests,
  checkServerConnection,
  resumeServerConnection,
} from "@/lib/server-connection";
import { onServerBack, orderedInput } from "./stream-session";

test("keys typed while one is on its way arrive after it, in the order typed", async () => {
  const arrived: string[] = [];
  const answers: (() => void)[] = [];
  const type = orderedInput((data) => {
    arrived.push(data);
    return new Promise<void>((resolve, reject) =>
      answers.push(arrived.length === 2 ? () => reject(new Error()) : resolve),
    );
  });
  type("l");
  type("s");
  type("\r");
  assert.deepEqual(arrived, ["l"]);
  answers[0]!();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(arrived, ["l", "s\r"]);
  // A lost request does not stop what is typed next.
  answers[1]!();
  await new Promise((r) => setImmediate(r));
  type("x");
  assert.deepEqual(arrived, ["l", "s\r", "x"]);
});

test("a cut stream is told once the panel is back, not when it goes away", async (t) => {
  await __resetServerConnectionForTests();
  t.after(() => __resetServerConnectionForTests());
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed");
  });
  let reopened = 0;
  const stop = onServerBack(() => reopened++);
  await checkServerConnection();
  assert.equal(reopened, 0);
  resumeServerConnection();
  assert.equal(reopened, 1);

  stop();
  await checkServerConnection();
  resumeServerConnection();
  assert.equal(reopened, 1);
});
