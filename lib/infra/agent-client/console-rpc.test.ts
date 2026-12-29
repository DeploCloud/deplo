import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";

import { status as GrpcStatus } from "@grpc/grpc-js";
import type { AgentChannel } from "./mtls-channel";
import { consoleRpc } from "./console-rpc";
import { mergeReplicaLogs } from "../../logs/merge-replicas";

// grpc-js ends a stream and then emits its error: the reader sees both.
function fail(stream: Readable, code: number) {
  stream.push(null);
  stream.emit("error", Object.assign(new Error("gone"), { code }));
}

test("one replica's failed log stream leaves the other one following", async () => {
  const streams: Readable[] = [];
  const conn = consoleRpc({
    client: {
      followLogs: () => {
        const s = new Readable({ objectMode: true, read() {} });
        streams.push(s);
        return s;
      },
    },
    close: () => {},
  } as unknown as AgentChannel);
  const merged = mergeReplicaLogs(
    ["web-1", "web-2"].map((tag) => ({
      tag,
      handle: conn.followLogs("prj_1", tag, 10),
    })),
    { timestamps: false, settleMs: 1 },
  );
  let out = "";
  let exits = 0;
  merged.onData((c) => (out += c.toString()));
  merged.onExit(() => exits++);

  fail(streams[0]!, GrpcStatus.NOT_FOUND);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(exits, 0);
  streams[1]!.push({ data: Buffer.from("still here\n") });
  await new Promise((r) => setTimeout(r, 20));
  assert.match(out, /web-2 \| still here/);

  streams[1]!.push(null);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(exits, 1);
});
