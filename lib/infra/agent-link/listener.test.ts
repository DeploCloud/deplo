import { test } from "node:test";
import assert from "node:assert/strict";
import { connect, createServer } from "node:net";
import type { AddressInfo } from "node:net";

import { keepAgentLinkListenerUp, stopAgentLinkListener } from "./listener";

test("a door whose port is taken at boot opens once the port frees up", async () => {
  const squatter = createServer();
  await new Promise<void>((r) => squatter.listen(0, "127.0.0.1", r));
  const { port } = squatter.address() as AddressInfo;
  let freed!: () => void;
  const retried = new Promise<void>((r) => (freed = r));
  try {
    await keepAgentLinkListenerUp({ port, host: "127.0.0.1" }, async () => {
      await new Promise<void>((r) => squatter.close(() => r()));
      freed();
      await new Promise((r) => setTimeout(r, 10));
    });
    await retried;
    // Only the background retry can be what answers there now.
    let answered = false;
    for (let i = 0; i < 100 && !answered; i++) {
      answered = await new Promise<boolean>((r) => {
        const sock = connect(port, "127.0.0.1", () => {
          sock.destroy();
          r(true);
        });
        sock.on("error", () => r(false));
      });
      if (!answered) await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(answered, "the door opened on its own");
  } finally {
    squatter.close();
    await stopAgentLinkListener();
  }
});
