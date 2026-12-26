import { test } from "node:test";
import assert from "node:assert/strict";

import { everyMachine, twinAt } from "./machines";

const rows = [
  { sourceId: "", ipAddress: "coolify.acme.test" },
  { sourceId: "srv-1", ipAddress: "203.0.113.10" },
];

test("a typed address that is another listed machine's is that machine", () => {
  assert.equal(twinAt(rows, "", " 203.0.113.10 ")?.sourceId, "srv-1");
  assert.equal(twinAt(rows, "srv-1", "203.0.113.10"), null, "never itself");
  assert.equal(twinAt(rows, "", "203.0.113.11"), null);
  assert.equal(twinAt(rows, "", "   "), null);
});

test("every team's machines are asked for, each one once", () => {
  const machine = (sourceId: string) => ({
    sourceId,
    name: sourceId,
    ipAddress: null,
    cloudflare: false,
    deploServerId: null,
    deploServerName: null,
    deploServerOnline: false,
  });
  assert.deepEqual(
    everyMachine([
      { servers: [machine("")] },
      { servers: [machine(""), machine("srv-2")] },
    ]).map((m) => m.sourceId),
    ["", "srv-2"],
  );
});
