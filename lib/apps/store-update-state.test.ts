import { test } from "node:test";
import assert from "node:assert/strict";

import type { StoreApp } from "@/lib/data/app-store/read";
import { nextArrives, storeUpdateLine } from "./store-update-state";

const next: NonNullable<StoreApp["next"]> = {
  release: 3,
  version: "2.1.0",
  publishedAt: "2026-12-01T00:00:00.000Z",
  security: false,
  needsYou: false,
  message: null,
  autoFrom: null,
};
const last: NonNullable<StoreApp["last"]> = {
  id: "upd_1",
  status: "done",
  phase: null,
  fromVersion: "2.0.0",
  toVersion: "2.1.0",
  error: null,
  automatic: true,
  startedAt: "2026-12-02T00:00:00.000Z",
  finishedAt: "2026-12-02T00:05:00.000Z",
  canGoBack: false,
  dataBack: false,
};

test("an App with nothing to do for a person says nothing", () => {
  assert.equal(storeUpdateLine({ next: null, last: null }), null);
  assert.equal(storeUpdateLine({ next: null, last }), null);
  const byItself = { ...next, autoFrom: "2026-12-04T00:00:00.000Z" };
  assert.equal(storeUpdateLine({ next: byItself, last: null }), null);
});

test("an update that waits for a person says so", () => {
  assert.equal(storeUpdateLine({ next, last: null }), "available");
  assert.equal(
    storeUpdateLine({ next: { ...next, security: true }, last: null }),
    "security",
  );
  assert.equal(
    storeUpdateLine({ next: { ...next, needsYou: true }, last: null }),
    "needsYou",
  );
});

test("a running update, and one going back, come before everything", () => {
  const running = { ...last, status: "running" as const };
  assert.equal(
    storeUpdateLine({ next, last: { ...running, phase: "copying" } }),
    "running",
  );
  assert.equal(
    storeUpdateLine({ next, last: { ...running, phase: "restoring" } }),
    "goingBack",
  );
});

test("a failed update stays in sight until a newer version takes its place", () => {
  const failed = { ...last, status: "failed" as const };
  assert.equal(storeUpdateLine({ next, last: failed }), "failed");
  assert.equal(
    storeUpdateLine({
      next: {
        ...next,
        version: "2.2.0",
        autoFrom: "2026-12-05T00:00:00.000Z",
      },
      last: failed,
    }),
    null,
  );
  const stuck = { ...failed, phase: "restoring" as const, canGoBack: true };
  assert.equal(storeUpdateLine({ next: null, last: stuck }), "stuck");
  // Its copy is gone, so there is nothing to go back to: an update is the way out.
  const lost = { ...stuck, canGoBack: false };
  assert.equal(storeUpdateLine({ next, last: lost }), "failed");
});

test("whoever went back from a version is not reminded of it", () => {
  const undone = { ...last, status: "undone" as const };
  assert.equal(storeUpdateLine({ next, last: undone }), null);
  assert.equal(
    storeUpdateLine({ next: { ...next, version: "2.2.0" }, last: undone }),
    "available",
  );
});

test("when the next version arrives depends on the App and on its switch", () => {
  const now = Date.parse("2026-12-10T00:00:00.000Z");
  const on = { autoUpdate: true, running: true, copiesAll: true };
  const at = (autoFrom: string) => ({ needsYou: false, autoFrom });
  assert.equal(nextArrives({ ...next, needsYou: true }, on, now), "needsYou");
  assert.equal(nextArrives(next, { ...on, autoUpdate: false }, now), "off");
  assert.equal(nextArrives(next, on, now), "held");
  assert.equal(nextArrives(next, { ...on, copiesAll: false }, now), "outside");
  const past = at("2026-12-09T00:00:00.000Z");
  assert.equal(nextArrives(past, on, now), "soon");
  assert.equal(nextArrives(past, { ...on, running: false }, now), "stopped");
  assert.equal(nextArrives(at("2026-12-11T00:00:00.000Z"), on, now), "from");
});
