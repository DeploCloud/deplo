import assert from "node:assert/strict";
import { test } from "node:test";
import type { Result } from "../src/shared/types";
import type { ServerRow } from "../src/staff/servers";
import { aService, hosting } from "./host";
import { refused, seed, staffActions, value } from "./sold";

test("what is sold counts the services that hold room, on their own server", async () => {
  const host = hosting();
  const service = (n: number, change: Parameters<typeof aService>[0]) =>
    aService({ id: `svc_${n}`, order_id: String(n), ...change });
  await seed(host, {
    services: [
      service(1, {}),
      service(2, { state: "suspended", disk_gb: null }),
      service(3, { state: "closing" }),
      service(4, { state: "deleted" }),
      service(5, { state: "failed" }),
      service(6, { server_id: "srv_2" }),
      service(7, { server_id: null, state: "provisioning" }),
    ],
  });
  const rows = value(await host.call<Result<ServerRow[]>>("servers.list"));
  assert.deepEqual(
    rows.map((r) => [r.serverId, r.services, r.sold]),
    [
      ["srv_1", 3, { cpuMillis: 3000, memoryMb: 6144, diskGb: 20 }],
      ["srv_2", 1, { cpuMillis: 1000, memoryMb: 2048, diskGb: 10 }],
    ],
  );
});

test("more services than one read answers are all counted", async () => {
  const host = hosting();
  const n = 1005;
  await host.inside(async () => {
    const { call } = await import("../src/shared/host");
    for (let i = 0; i < n; i += 100)
      await call("storage.insert", {
        table: "services",
        rows: Array.from({ length: Math.min(100, n - i) }, (_, j) => ({
          ...aService({ id: `svc_${i + j}`, order_id: `o${i + j}` }),
        })),
      });
  });
  const [row] = value(await host.call<Result<ServerRow[]>>("servers.list"));
  assert.equal(row.services, n);
});

test("room below zero and a size nobody knows are passed on as they are", async () => {
  const host = hosting();
  host.deplo.servers[0].size = { cpuMillis: -500, memoryMb: -1024, diskGb: 0 };
  host.deplo.servers[1].size = null;
  const rows = value(await host.call<Result<ServerRow[]>>("servers.list"));
  assert.equal(rows[0].room?.memoryMb, -1024);
  assert.equal(rows[0].vcpusPerCore, 1);
  assert.equal(rows[1].room, null);
});

test("accepting a server is written with who did it, and a refusal says why", async () => {
  const host = hosting();
  const accept = (serverId: string, accepted = true) =>
    host.call<Result<null>>("servers.accept", { serverId, accepted });
  value(await accept("srv_1"));
  assert.equal(host.deplo.servers[0].accepted, true);
  value(await accept("srv_1", false));
  assert.deepEqual(refused(await accept("gone")), ["server_not_found"]);
  host.deplo.servers[1].online = false;
  assert.deepEqual(refused(await accept("srv_2")), ["server_unreachable"]);
  assert.deepEqual(
    (await staffActions(host))
      .map((r) => [r.action, r.target, r.detail, r.user_id])
      .sort(),
    [
      ["servers.accept", "server-1", "accepted", "user_1"],
      ["servers.accept", "server-1", "no longer accepted", "user_1"],
    ],
  );
});
