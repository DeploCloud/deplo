import { test } from "node:test";
import assert from "node:assert/strict";

import { firstProblem, withProbe } from "@/lib/backups/destination-probe";

const probe = {
  status: "error" as const,
  lastTestError: "refused",
  lastTestAt: "2026-12-26T10:00:00.000Z",
  freeBytes: null,
  totalBytes: null,
};
const row = (status: string, lastTestAt: string | null) => ({
  status,
  lastTestError: null as string | null,
  lastTestAt,
});

test("a test run after the page's probe is the one shown", () => {
  const tested = row("connected", "2026-12-26T10:05:00.000Z");
  assert.equal(withProbe(tested, probe), tested);
});

test("the probe is shown over an older or missing test", () => {
  for (const at of [null, "2026-12-26T09:00:00.000Z"])
    assert.equal(withProbe(row("connected", at), probe).status, "error");
});

test("a test that ran and failed is a problem, not a success", () => {
  const ran = (ok: boolean) => ({ ok: true as const, data: { ok } });
  const read = (d?: { ok: boolean }) => (d?.ok ? null : "Unreachable");
  assert.equal(firstProblem([ran(true), ran(false)], read), "Unreachable");
  assert.equal(firstProblem([ran(true)], read), null);
  assert.equal(
    firstProblem([{ ok: false as const, error: "Refused" }], read),
    "Refused",
  );
});
