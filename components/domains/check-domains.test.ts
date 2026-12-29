import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

import { checkDomains } from "./check-domains";

const unsettled = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `dom_${i}`, status: "pending" }));

test("domains are checked three at a time, and each new status is told once", async () => {
  let running = 0;
  let most = 0;
  const told: string[] = [];
  const result = await checkDomains(
    unsettled(7),
    async (d) => {
      most = Math.max(most, ++running);
      await sleep(5);
      running--;
      return d.id === "dom_2" || d.id === "dom_6" ? "valid" : "pending";
    },
    (d, status) => told.push(`${d.id} ${status}`),
    new AbortController().signal,
  );
  assert.equal(most, 3);
  assert.deepEqual(told.sort(), ["dom_2 valid", "dom_6 valid"]);
  assert.deepEqual(result, { changed: true, allFailed: false });
});

test("only a round where every check failed counts as failed", async () => {
  const round = (ok: number, n = 4) =>
    checkDomains(
      unsettled(n),
      async (d) => (Number(d.id.slice(4)) < ok ? "pending" : null),
      () => assert.fail("nothing changed"),
      new AbortController().signal,
    );
  assert.equal((await round(0)).allFailed, true);
  assert.equal((await round(1)).allFailed, false);
  assert.equal((await round(0, 0)).allFailed, false);
});

test("a stopped round asks nothing more and tells nothing", async () => {
  const stop = new AbortController();
  let asked = 0;
  await checkDomains(
    unsettled(6),
    async () => {
      asked++;
      stop.abort();
      return "valid";
    },
    () => assert.fail("the round was stopped"),
    stop.signal,
  );
  assert.equal(asked, 1);
});
