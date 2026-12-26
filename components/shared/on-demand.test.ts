import assert from "node:assert/strict";
import { test } from "node:test";
import { lazyFile } from "./on-demand";

test("a file is fetched once and is then at hand", async () => {
  let fetched = 0;
  const file = lazyFile(async () => ++fetched);
  assert.equal(file.now(), undefined);
  assert.deepEqual(await Promise.all([file.load(), file.load()]), [1, 1]);
  assert.equal(await file.load(), 1);
  assert.equal(file.now(), 1);
});

test("a fetch that failed is tried again on the next ask", async () => {
  let online = false;
  const file = lazyFile(async () => {
    if (!online) throw new Error("offline");
    return "dialog";
  });
  await assert.rejects(file.load(), /offline/);
  assert.equal(file.now(), undefined);
  online = true;
  assert.equal(await file.load(), "dialog");
});
