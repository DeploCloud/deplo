import { test } from "node:test";
import assert from "node:assert/strict";

import type { ContainerStat } from "../agent/gen/index.deplo.agent.v1";
import {
  aggregateContainerStats,
  tagReplicaMetrics,
} from "./container-metrics";

const HOST = { memTotal: 23.42 * 1024 ** 3, cpuCores: 8 };

function stat(name: string, over: Partial<ContainerStat> = {}): ContainerStat {
  return {
    name,
    cpuPct: 0,
    memUsed: 0,
    memLimit: HOST.memTotal,
    memPct: 0,
    netRx: 0,
    netTx: 0,
    blockRead: 0,
    blockWrite: 0,
    pids: 1,
    running: true,
    projectId: "prj_1",
    containerId: `cid_${name}`,
    state: "running",
    health: "",
    restartCount: 0,
    netNsId: 0,
    netNsHost: false,
    oomKills: 0,
    answer: "",
    ...over,
  };
}

test("the memory ceiling is the machine, counted once and unmoved by a stop", () => {
  const two = aggregateContainerStats(
    "prj_1",
    [stat("web", { memUsed: 800 }), stat("worker", { memUsed: 200 })],
    1,
    HOST,
  );
  assert.equal(two.memLimit, HOST.memTotal);
  assert.equal(two.memUsed, 1000);

  const one = aggregateContainerStats(
    "prj_1",
    [
      stat("web", { memUsed: 800 }),
      stat("worker", { running: false, state: "exited" }),
    ],
    2,
    HOST,
  );
  assert.equal(one.memLimit, two.memLimit, "the machine did not get smaller");
  assert.equal(one.containers, 2, "a stopped container is still in the stack");
  assert.equal(one.running, 1);
});

test("real per-container caps are still the budget when they are smaller", () => {
  const cap = 512 * 1024 ** 2;
  const agg = aggregateContainerStats(
    "prj_1",
    [
      stat("web", { memLimit: cap, memUsed: 100 }),
      stat("worker", { memLimit: cap, memUsed: 100 }),
    ],
    1,
    HOST,
  );
  assert.equal(agg.memLimit, 2 * cap);
});

test("containers sharing a network namespace contribute one counter", () => {
  const agg = aggregateContainerStats(
    "prj_1",
    [
      stat("app", { netNsId: 4026532001, netRx: 500, netTx: 100 }),
      stat("vpn-sidecar", { netNsId: 4026532001, netRx: 500, netTx: 100 }),
    ],
    1,
    HOST,
  );
  assert.equal(agg.netRx, 500, "the shared namespace was counted twice");
  assert.equal(agg.netTx, 100);
  assert.equal(agg.pids, 2);
});

test("separate namespaces still both count", () => {
  const agg = aggregateContainerStats(
    "prj_1",
    [
      stat("a", { netNsId: 1, netRx: 500 }),
      stat("b", { netNsId: 2, netRx: 300 }),
    ],
    1,
    HOST,
  );
  assert.equal(agg.netRx, 800);
});

test("no namespace id falls back to per-container counting", () => {
  const agg = aggregateContainerStats(
    "prj_1",
    [stat("a", { netRx: 500 }), stat("b", { netRx: 300 })],
    1,
    HOST,
  );
  assert.equal(agg.netRx, 800);
});

test("a host-networked container adds no traffic to its stack", () => {
  const agg = aggregateContainerStats(
    "prj_1",
    [
      stat("app", { netNsId: 7, netRx: 500 }),
      stat("vpn", { netNsHost: true, netRx: 51_000_000_000, memUsed: 40 }),
    ],
    1,
    HOST,
  );
  assert.equal(agg.netRx, 500);
  assert.equal(agg.running, 2);
  assert.equal(agg.memUsed, 40);
});

test("the frame's core count rides along with the sample", () => {
  const agg = aggregateContainerStats(
    "prj_1",
    [stat("web", { cpuPct: 299 })],
    1,
    HOST,
  );
  assert.equal(agg.cpu, 299);
  assert.equal(agg.hostCores, 8);
});

test("a stack with nothing running measures zero, not a fabricated ceiling", () => {
  const agg = aggregateContainerStats(
    "prj_1",
    [stat("web", { running: false, state: "exited" })],
    1,
    HOST,
  );
  assert.equal(agg.running, 0);
  assert.equal(agg.memUsed, 0);
  assert.equal(agg.memPct, 0);
});

test("the breakdown names each replica and the total still counts them all", () => {
  const stats = [3, 1, 2].map((n) =>
    stat(`deplo-web-deplo-web-${n}`, { memUsed: 100 * n, cpuPct: n }),
  );
  const agg = aggregateContainerStats("prj_1", stats, 1, HOST);
  assert.equal(agg.memUsed, 600, "the App's total");
  assert.equal(agg.running, 3);
  assert.deepEqual(
    tagReplicaMetrics(agg.instances, "web").map((i) => [i.replica, i.memUsed]),
    [
      ["web-1", 100],
      ["web-2", 200],
      ["web-3", 300],
    ],
  );
});

test("a stack of single containers has no replica names and keeps its order", () => {
  const agg = aggregateContainerStats(
    "prj_1",
    [stat("deplo-shop-db-1"), stat("deplo-shop-api-1")],
    1,
    HOST,
  );
  assert.deepEqual(
    tagReplicaMetrics(agg.instances, "shop").map((i) => [i.name, i.replica]),
    [
      ["deplo-shop-db-1", null],
      ["deplo-shop-api-1", null],
    ],
  );
});

test("a container the server agent's check calls not answering reads unhealthy", () => {
  const agg = aggregateContainerStats(
    "prj_1",
    [
      stat("web-1", { health: "healthy", answer: "not_answering" }),
      stat("web-2", { health: "", answer: "answering" }),
      stat("web-3", { health: "unhealthy", answer: "answering" }),
      stat("worker", { health: "healthy" }),
    ],
    1,
    HOST,
  );
  assert.deepEqual(
    agg.instances.map((i) => i.health),
    ["unhealthy", "healthy", "unhealthy", "healthy"],
  );
});
