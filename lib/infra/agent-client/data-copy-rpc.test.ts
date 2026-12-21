import { test } from "node:test";
import assert from "node:assert/strict";

import { dataCopyRpc } from "./data-copy-rpc";
import type { AgentChannel } from "./mtls-channel";

const untouched = {
  client: {
    volumeUsage: () => assert.fail("an empty list must not reach the agent"),
  },
} as unknown as AgentChannel;

test("an empty list of volumes weighs nothing without asking the agent", async () => {
  const rpc = dataCopyRpc(untouched);
  assert.deepEqual(await rpc.volumeUsage([]), new Map());
  assert.deepEqual(await rpc.volumeSizes([]), { bytes: 0, largest: 0 });
});
