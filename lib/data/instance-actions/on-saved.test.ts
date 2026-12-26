import assert from "node:assert/strict";
import { mock, test } from "node:test";

import {
  linkWaitMs,
  withLinkWait,
} from "../../infra/agent-client/channel-pool";
import { LINK_WAIT_MS } from "../../infra/agent-link/protocol";
import { holdKeyedLock } from "../keyed-mutex";
import { onceSaved, whenFree } from "./on-saved";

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

test("an action waits a moment for a lock, never behind it", async () => {
  const release = await holdKeyedLock("team-lifecycle:busy");
  setTimeout(release, 200);
  await whenFree("team-lifecycle:busy");
  const again = await holdKeyedLock("team-lifecycle:busy");
  const started = performance.now();
  await assert.rejects(whenFree("team-lifecycle:busy"), {
    code: "UNAVAILABLE",
  });
  assert.ok(performance.now() - started < 3000);
  again();
});

test("what is left after the answer waits for a server as long as anyone", async () => {
  const waits: number[] = [];
  let ended = () => {};
  const end = new Promise<void>((r) => (ended = r));
  await withLinkWait(2_000, () =>
    onceSaved<string>("teams.reactivate", async (saved) => {
      waits.push(linkWaitMs());
      await (async () => saved("ok"))();
      waits.push(linkWaitMs());
      ended();
    }),
  );
  await end;
  assert.deepEqual(waits, [2_000, LINK_WAIT_MS]);
});
