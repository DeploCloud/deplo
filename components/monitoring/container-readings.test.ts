import { test } from "node:test";
import assert from "node:assert/strict";
import { createFormatter, createTranslator } from "next-intl";

import {
  containerHeadline,
  containerStats,
  formatReading,
  readings,
  type ContainerSample,
} from "./container-readings";
import { messagesFor } from "@/lib/i18n/catalog";
import { formats } from "@/lib/i18n/format";

const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "monitoring.readings",
});
const f = formats(createFormatter({ locale: "en", onError: () => {} }), "en");

const GB = 1024 ** 3;
const sample = (over: Partial<ContainerSample>): ContainerSample => ({
  online: true,
  ts: 0,
  cpu: 0,
  memUsed: 0,
  memLimit: 8 * GB,
  memPct: 0,
  netRx: 0,
  netTx: 0,
  blockRead: 0,
  blockWrite: 0,
  pids: 1,
  running: 1,
  containers: 1,
  hostCores: 8,
  ...over,
});
const NONE = { cpuCores: null, memoryMb: null };

test("CPU is a share of the server, never past 100%", () => {
  const s = sample({ cpu: 400 });
  const [r] = readings([s], NONE);
  assert.equal(r.cpu, 50);
  assert.deepEqual(containerHeadline(t, f, "cpu", s, r, NONE), [
    "50%",
    "of the server, 4.00 of 8 cores",
  ]);
});

test("with a limit, CPU is a share of the limit on every running copy", () => {
  const limits = { cpuCores: 0.5, memoryMb: 512 };
  const s = sample({ cpu: 50, running: 2 });
  const [r] = readings([s], limits);
  assert.equal(r.cpu, 50);
  assert.deepEqual(
    containerHeadline(t, f, "cpu", s, r, limits)[1],
    "of its limit, 0.50 of 1 core",
  );
  const limit = containerStats(t, f, "cpu", [r], s, limits).find(
    (x) => x.limit,
  );
  assert.equal(limit?.value, "1 core");
  assert.equal(
    containerStats(t, f, "memory", [r], s, limits).find((x) => x.limit)?.value,
    "1 GB",
  );
});

test("disk and network are rates between two samples", () => {
  const a = sample({ ts: 0, blockRead: 0, blockWrite: 0, netRx: 0, netTx: 0 });
  const b = sample({
    ts: 2000,
    blockRead: 2048,
    blockWrite: 0,
    netRx: 4096,
    netTx: 1024,
  });
  const [first, second] = readings([a, b], NONE);
  assert.equal(formatReading(f, "disk", first), "0 B/s");
  assert.equal(formatReading(f, "disk", second), "1 KB/s");
  assert.deepEqual(containerHeadline(t, f, "network", b, second, NONE), [
    "2 KB/s",
    "in · 512 B/s out",
  ]);
});

test("small shares keep a decimal, large ones round", () => {
  const [small] = readings([sample({ cpu: 4 })], NONE);
  const [large] = readings([sample({ cpu: 100 * 8 * 0.42 })], NONE);
  assert.equal(formatReading(f, "cpu", small), "0.5%");
  assert.equal(formatReading(f, "cpu", large), "42%");
});
