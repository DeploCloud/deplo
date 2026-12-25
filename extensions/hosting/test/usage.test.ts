import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { DeploError } from "@deplocloud/sdk/test";
import { budget } from "../src/shared/host";
import { diskUsedMb, usageOf } from "../src/usage";
import { ask, connected, put, short } from "./api-helpers";
import { aCustomer, aService, type HostingHost } from "./host";

const MB = 1024 ** 2;
const usageCalls = (host: HostingHost) =>
  host.calls.filter((c) => c.action === "usage.read").map((c) => c.input);

/** A Managed in team_m, and two Apps of one customer in team_1. */
async function measured() {
  const host = await connected();
  await put(host, "customers", aCustomer());
  await put(
    host,
    "services",
    aService({
      order_id: "m",
      id: "svc_1",
      mode: "managed",
      team_id: "team_m",
      app_id: null,
    }),
    aService({ order_id: "a1", id: "svc_2", app_id: "app_1" }),
    aService({
      order_id: "a2",
      id: "svc_3",
      app_id: "app_2",
      state: "suspended",
    }),
  );
  const { deplo } = host;
  const seed = (id: string) =>
    deplo.teams.set(id, {
      id,
      name: id,
      slug: id,
      ownerUserId: "usr",
      preset: "one_app",
      deleteWhenEmpty: true,
      quota: null,
      suspendedAt: null,
      suspendedReason: null,
      suspendedPayUrl: null,
      closesAt: null,
      pendingStops: [],
    });
  seed("team_m");
  seed("team_1");
  for (const id of ["app_1", "app_2"])
    deplo.apps.set(id, {
      id,
      teamId: "team_1",
      serverId: "srv_1",
      name: id,
    } as never);
  return host;
}

test("a Managed has its team's numbers, each App its own, and each is read once a month", async () => {
  const host = await measured();
  host.deplo.usage.set("team_m", {
    cpuMillis: 140.4,
    memoryBytes: 611 * MB,
    diskBytes: 812.4 * MB,
    trafficInBytes: 20 * MB,
    trafficOutBytes: 100 * MB,
    sampledAt: "2026-12-26T10:00:00.000Z",
  });
  host.deplo.appUsage.set("app_1", {
    cpuMillis: 0,
    memoryBytes: 64 * MB,
    diskBytes: 5 * MB,
    trafficInBytes: 1 * MB,
    trafficOutBytes: 2 * MB,
    sampledAt: "2026-12-26T10:00:00.000Z",
  });
  const { json } = await ask(host, "GET", "/usage");
  const now = new Date();
  const [current, previous] = [0, 1].map((back) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back))
      .toISOString()
      .slice(0, 7),
  );
  const nothing = {
    disk_mb: null,
    traffic_mb: null,
    cpu_millis: null,
    memory_mb: null,
  };
  const sold = { cpu_millis: 1000, memory_mb: 2048, disk_gb: 10 };
  assert.deepEqual(json, {
    usage: [
      {
        order_id: "m",
        sold,
        current_month: {
          month: current,
          disk_mb: 812,
          traffic_mb: 120,
          cpu_millis: 140,
          memory_mb: 611,
        },
        previous_month: { month: previous, ...nothing, traffic_mb: 120 },
      },
      {
        order_id: "a1",
        sold,
        current_month: {
          month: current,
          disk_mb: 5,
          traffic_mb: 3,
          cpu_millis: 0,
          memory_mb: 64,
        },
        previous_month: { month: previous, ...nothing, traffic_mb: 3 },
      },
      {
        order_id: "a2",
        sold,
        current_month: { month: current, ...nothing },
        previous_month: { month: previous, ...nothing },
      },
    ],
    next_cursor: null,
  });
  const asked = usageCalls(host).map((i) => JSON.stringify(i));
  assert.equal(asked.length, 6);
  assert.equal(new Set(asked).size, 6, "nothing is read twice");
  assert.deepEqual(
    (await ask(host, "GET", "/services/a1/usage")).json,
    json.usage[1],
  );
});

test("what is not measured, or not there, is null and never zero", async () => {
  const host = await measured();
  await put(
    host,
    "services",
    aService({
      order_id: "new",
      id: "svc_4",
      team_id: null,
      app_id: null,
      state: "provisioning",
    }),
    aService({
      order_id: "gone",
      id: "svc_5",
      team_id: "team_gone",
      state: "deleted",
    }),
  );
  host.deplo.appUsage.set("app_1", {
    cpuMillis: null,
    memoryBytes: null,
    diskBytes: 0,
    trafficInBytes: null,
    trafficOutBytes: null,
    sampledAt: null,
  });
  const month = async (id: string) => {
    const { json } = await ask(host, "GET", `/services/${id}/usage`);
    const { disk_mb, traffic_mb, cpu_millis, memory_mb } = json.current_month;
    return [disk_mb, traffic_mb, cpu_millis, memory_mb];
  };
  assert.deepEqual(
    await month("a1"),
    [0, null, null, null],
    "a measured zero stays a zero",
  );
  for (const id of ["m", "a2", "new", "gone"])
    assert.deepEqual(await month(id), [null, null, null, null], id);
});

test("pages of 25 that end, only what is active or suspended, each once", async () => {
  const host = await connected();
  await put(host, "customers", aCustomer());
  const live: string[] = [];
  for (let n = 100; n < 180; n++) {
    const state = (["active", "suspended", "deleted", "failed"] as const)[
      n % 4
    ];
    if (n % 4 < 2) live.push(`${n}`);
    await put(
      host,
      "services",
      aService({ order_id: `${n}`, id: `svc_${n}`, state, team_id: null }),
    );
  }
  const seen: string[] = [];
  const sizes: number[] = [];
  let cursor: string | null = null;
  do {
    const {
      json,
    }: { json: { usage: { order_id: string }[]; next_cursor: string | null } } =
      await ask(
        host,
        "GET",
        `/usage${cursor === null ? "" : `?cursor=${cursor}`}`,
      );
    sizes.push(json.usage.length);
    seen.push(...json.usage.map((u) => u.order_id));
    assert.notEqual(json.next_cursor, cursor);
    cursor = json.next_cursor;
  } while (cursor !== null);
  assert.deepEqual(sizes, [25, 15]);
  assert.deepEqual(seen, live);
  assert.equal(
    short(await ask(host, "GET", `/usage?cursor=${"a".repeat(201)}`)),
    "400 invalid_request",
  );
  assert.equal(
    short(await ask(host, "GET", "/usage?cursor=a%00")),
    "400 invalid_request",
  );
});

test("a full page of services takes less than the calls of a run", async () => {
  const host = await measured();
  for (let n = 10; n < 40; n++)
    await put(
      host,
      "services",
      aService({ order_id: `${n}`, id: `svc_9${n}`, app_id: "app_1" }),
    );
  assert.equal((await ask(host, "GET", "/usage")).json.usage.length, 25);
  assert.ok(host.calls.length <= 100, `${host.calls.length} calls`);
});

test("when the time ends the page is shorter, its cursor goes on, and one is always done", async () => {
  mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-26T10:00:00Z"),
  });
  try {
    const host = await measured();
    const read = host.answers["usage.read"] as (i: object) => unknown;
    host.answers["usage.read"] = (input: object) => {
      mock.timers.tick(5_000);
      return read(input);
    };
    const first = (await ask(host, "GET", "/usage")).json;
    assert.deepEqual(
      first.usage.map((u: { order_id: string }) => u.order_id),
      ["m"],
    );
    assert.ok(first.next_cursor);
    const second = (
      await ask(host, "GET", `/usage?cursor=${first.next_cursor}`)
    ).json;
    assert.deepEqual(
      second.usage.map((u: { order_id: string }) => u.order_id),
      ["a1"],
    );
    await host.inside(async () => {
      assert.equal(
        (await usageOf([aService(), aService()], budget(0))).length,
        1,
      );
    });
  } finally {
    mock.timers.reset();
  }
});

test("a Deplo that does not answer is not a service that used nothing", async () => {
  const host = await measured();
  host.answers["usage.read"] = () => {
    throw new DeploError("UNAVAILABLE", "down");
  };
  const quiet = mock.method(console, "error", () => {});
  try {
    assert.equal(short(await ask(host, "GET", "/usage")), "503 unavailable");
  } finally {
    quiet.mock.restore();
  }
});

test("diskUsedMb is of the service alone", async () => {
  const host = await measured();
  host.deplo.appUsage.set("app_1", {
    cpuMillis: null,
    memoryBytes: null,
    diskBytes: 7 * MB,
    trafficInBytes: null,
    trafficOutBytes: null,
    sampledAt: null,
  });
  await host.inside(async () => {
    assert.equal(await diskUsedMb(aService({ app_id: "app_1" })), 7);
    assert.equal(await diskUsedMb(aService({ app_id: "app_2" })), null);
    assert.equal(await diskUsedMb(aService({ team_id: null })), null);
    assert.equal(
      await diskUsedMb(aService({ mode: "managed", team_id: "team_m" })),
      null,
    );
  });
});
