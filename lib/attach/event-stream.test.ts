import { mock, test } from "node:test";
import assert from "node:assert/strict";

import { sessionEventStream } from "./event-stream";

test("a quiet stream still sends something, or a proxy such as Cloudflare cuts it", async (t) => {
  mock.timers.enable({ apis: ["setInterval"] });
  t.after(() => mock.timers.reset());
  const viewer = new AbortController();
  const session: { id: string; onExit?: (error?: string) => void } = {
    id: "log_1",
  };
  const res = sessionEventStream(
    new Request("https://deplo.example.com/", { signal: viewer.signal }),
    session,
    () => () => {},
  );
  const reader = res.body!.getReader();
  const read = async () =>
    new TextDecoder().decode((await reader.read()).value);
  assert.match(await read(), /^event: session/);
  mock.timers.tick(30_000);
  assert.match(await read(), /^:/);
  session.onExit?.();
  assert.match(await read(), /^event: exit/);
  mock.timers.tick(60_000);
  assert.equal((await reader.read()).done, true);
});
