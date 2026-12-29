import { test } from "node:test";
import assert from "node:assert/strict";
import { tookDespiteRestart } from "./proxy-restart";

const lost = {
  ok: false,
  error: "Can't reach the server",
  lost: true,
} as const;

test("an answer cut off by the proxy's restart is asked for again", async () => {
  let asked = 0;
  const check = async () => ++asked === 3;
  assert.equal(await tookDespiteRestart(lost, check, 0), true);
  assert.equal(asked, 3);
  assert.equal(await tookDespiteRestart(lost, async () => false, 0), false);
});

test("an answer that did arrive is believed", async () => {
  const never = async () => assert.fail("asked again");
  assert.equal(await tookDespiteRestart({ ok: true }, never, 0), true);
  assert.equal(
    await tookDespiteRestart({ ok: false, error: "No" }, never, 0),
    false,
  );
});
