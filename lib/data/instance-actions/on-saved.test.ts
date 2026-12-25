import assert from "node:assert/strict";
import { mock, test } from "node:test";

import { onceSaved } from "./on-saved";

test("answers before the work ends, and logs what fails after", async () => {
  let fail!: (e: Error) => void;
  const work = new Promise<void>((_, reject) => (fail = reject));
  const log = mock.method(console, "error", () => {});
  try {
    const answer = await onceSaved<string>("apps.suspend", async (saved) => {
      saved("ok");
      await work;
    });
    assert.equal(answer, "ok");
    assert.equal(log.mock.callCount(), 0);
    fail(new Error("the server went away"));
    await new Promise((r) => setImmediate(r));
    assert.equal(log.mock.callCount(), 1);
  } finally {
    log.mock.restore();
  }
});

test("a refusal comes back at once, and so does work that saved nothing", async () => {
  await assert.rejects(
    onceSaved("apps.suspend", async () => {
      throw new Error("no such App");
    }),
    /no such App/,
  );
  await assert.rejects(
    onceSaved("apps.suspend", async () => {}),
    /without saving/,
  );
});
