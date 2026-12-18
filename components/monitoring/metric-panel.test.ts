import { test } from "node:test";
import assert from "node:assert/strict";
import { createFormatter, createTranslator } from "next-intl";

import { serverStats } from "./metric-panel";
import { fmtClock } from "./dashboard-parts";
import type { ServerMetrics } from "@/lib/data/monitoring";
import { messagesFor } from "@/lib/i18n/catalog";
import { formats } from "@/lib/i18n/format";

const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "monitoring.readings",
});
const f = formats(createFormatter({ locale: "en", onError: () => {} }), "en");

const GB = 1024 ** 3;
const sample = (ts: number, cpu: number, memUsed: number): ServerMetrics => ({
  serverId: "srv",
  online: true,
  traefik: true,
  cpu,
  cpuCores: 8,
  memUsed,
  memTotal: 16 * GB,
  memPct: (memUsed / (16 * GB)) * 100,
  memFree: 16 * GB - memUsed,
  memCache: 0,
  diskUsed: 0,
  diskTotal: 0,
  diskPct: 0,
  netRx: 0,
  netTx: 0,
  load: [0, 0, 0],
  uptimeSec: 0,
  containers: 0,
  agentVersion: null,
  expectedAgentVersion: "",
  source: "agent",
  ts,
});
const window = [
  sample(1000, 10, 4 * GB),
  sample(2000, 40, 8 * GB),
  sample(3000, 25, 6 * GB),
];

test("CPU reads its average in cores, its peak with the time, and the cores it has", () => {
  assert.deepEqual(serverStats(t, f, "cpu", window), [
    { label: "Average", value: "25%", sub: "2.0 of 8 cores" },
    { label: "Peak", value: "40%", sub: `at ${fmtClock(2000)}` },
    { label: "Capacity", value: "8 cores" },
  ]);
});

test("memory reads in sizes, and its capacity says what is still free", () => {
  assert.deepEqual(serverStats(t, f, "memory", window), [
    { label: "Average", value: "6 GB", sub: "38%" },
    { label: "Peak", value: "8 GB", sub: `at ${fmtClock(2000)}` },
    { label: "Capacity", value: "16 GB", sub: "10 GB free" },
  ]);
});
