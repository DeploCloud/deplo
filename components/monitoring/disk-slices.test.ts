import { test } from "node:test";
import assert from "node:assert/strict";
import { createTranslator } from "next-intl";

import { messagesFor } from "@/lib/i18n/catalog";
import { diskSlices, type DiskWorkloadRow } from "./disk-slices";

const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "monitoring.disk",
});

const w = (id: string, bytes: number): DiskWorkloadRow => ({
  id,
  kind: "app",
  name: id,
  logo: null,
  logoTone: null,
  engine: null,
  href: null,
  bytes,
});

test("the three biggest by name, the rest together, then cleanup, system and free", () => {
  const slices = diskSlices({
    t,
    workloads: [w("a", 40), w("b", 20), w("c", 10), w("d", 5), w("e", 5)],
    cleanable: 30,
    used: 200,
    total: 300,
  });
  assert.deepEqual(
    slices.map((s) => [s.label, s.bytes]),
    [
      ["a", 40],
      ["b", 20],
      ["c", 10],
      ["2 other apps and databases", 10],
      ["Can be cleaned up", 30],
      ["System and images in use", 90],
      ["Free", 100],
    ],
  );
  assert.equal(
    slices.reduce((t, s) => t + s.bytes, 0),
    300,
  );
});

test("cleanup never claims more than the disk holds beyond the apps, and unknown shows nothing", () => {
  const over = diskSlices({
    t,
    workloads: [w("a", 80)],
    cleanable: 500,
    used: 100,
    total: 100,
  });
  assert.deepEqual(
    over.map((s) => [s.key, s.bytes]),
    [
      ["a", 80],
      ["cleanable", 20],
      ["system", 0],
      ["free", 0],
    ],
  );
  const unknown = diskSlices({
    t,
    workloads: [],
    cleanable: null,
    used: 50,
    total: 100,
  });
  assert.deepEqual(
    unknown.map((s) => s.key),
    ["system", "free"],
  );
});

test("a single leftover is named in the singular", () => {
  const slices = diskSlices({
    t,
    workloads: [w("a", 4), w("b", 3), w("c", 2), w("d", 1)],
    cleanable: 0,
    used: 10,
    total: 20,
  });
  assert.equal(slices[3].label, "1 other app or database");
});
