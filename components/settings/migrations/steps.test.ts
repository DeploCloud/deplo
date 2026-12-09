import test from "node:test";
import assert from "node:assert/strict";
import { createTranslator } from "next-intl";

import { messagesFor } from "@/lib/i18n/catalog";
import {
  needsYou,
  reportBadges,
  runOutcome,
  reportLevel,
  reviewShows,
  stepAfterScan,
  stepAfterReport,
  stepReachable,
  stepsFor,
  type StepId,
  type StepProgress,
  type TakeoverMode,
} from "./steps";

const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "migrations.steps",
});

const ids = (
  canInvite: boolean,
  canTakeOver: boolean,
  mode: TakeoverMode | null = "migrate",
) => stepsFor(t, canInvite, canTakeOver, mode).map((s) => s.id);

test("the plain migration starts on its source and ends on the report", () => {
  assert.deepEqual(ids(true, false), [
    "source",
    "connect",
    "install",
    "review",
    "people",
    "done",
  ]);
});

test("People is an instance admin's step", () => {
  assert.deepEqual(ids(false, false), [
    "source",
    "connect",
    "install",
    "review",
    "done",
  ]);
});

test("a whole Deplo moving here is a source, a code and its preview", () => {
  assert.deepEqual(
    stepsFor(t, true, false, "migrate", "move").map((s) => s.id),
    ["source", "connect", "review"],
  );
});

test("a takeover never asks for a source", () => {
  assert.ok(!ids(true, true).includes("source"));
});

test("Choose is the question before the rail, and Take over is last", () => {
  assert.deepEqual(ids(true, true), [
    "connect",
    "install",
    "review",
    "people",
    "takeover",
    "done",
  ]);
  assert.deepEqual(ids(false, true).slice(-2), ["takeover", "done"]);
  assert.ok(!ids(true, true).includes("choose"));
});

test("a clean takeover has nothing to connect to", () => {
  assert.deepEqual(ids(true, true, "clean"), ["takeover", "done"]);
});

test("nothing has been chosen yet, so the rail shows the migration", () => {
  assert.deepEqual(ids(true, true, null), ids(true, true, "migrate"));
});

test("every step is labelled", () => {
  for (const s of [
    ...stepsFor(t, true, true),
    ...stepsFor(t, true, true, "clean"),
  ])
    assert.ok(s.label.length > 0, `${s.id} has no label`);
  assert.equal(
    stepsFor(t, true, true).find((s) => s.id === "takeover")?.label,
    "Take over",
  );
});

const NOTHING: StepProgress = {
  path: "import",
  movePreview: false,
  mode: null,
  isTakeover: true,
  plan: false,
  machinesReady: false,
  runId: null,
  reportDone: false,
  showPeople: false,
  teamsLeft: 0,
  inFlight: false,
  takeoverDone: false,
};

const open = (at: Partial<StepProgress>): StepId[] =>
  (
    [
      "choose",
      "connect",
      "install",
      "review",
      "people",
      "takeover",
      "done",
    ] as StepId[]
  ).filter((s) => stepReachable(s, { ...NOTHING, ...at }));

test("a fresh takeover opens on the choice and nothing else", () => {
  assert.deepEqual(open({}), ["choose", "connect"]);
});

test("Install waits for a scan, Review for the machines", () => {
  assert.deepEqual(open({ mode: "migrate", plan: true }), [
    "choose",
    "connect",
    "install",
  ]);
  assert.ok(
    stepReachable("review", {
      ...NOTHING,
      mode: "migrate",
      plan: true,
      machinesReady: true,
    }),
  );
});

test("Take over is closed until a run has finished", () => {
  const at = { mode: "migrate" as const, plan: true, machinesReady: true };
  assert.equal(stepReachable("takeover", { ...NOTHING, ...at }), false);
  assert.equal(
    stepReachable("takeover", { ...NOTHING, ...at, runId: "dimp_1" }),
    false,
  );
  assert.ok(
    stepReachable("takeover", {
      ...NOTHING,
      ...at,
      runId: "dimp_1",
      reportDone: true,
    }),
  );
});

test("a team still queued holds the takeover", () => {
  assert.equal(
    stepReachable("takeover", {
      ...NOTHING,
      mode: "migrate",
      reportDone: true,
      teamsLeft: 1,
    }),
    false,
  );
});

test("a clean takeover is open straight away", () => {
  assert.deepEqual(open({ mode: "clean" }), ["choose", "takeover"]);
});

test("nothing but Review while a run is moving", () => {
  assert.deepEqual(
    open({
      mode: "migrate",
      plan: true,
      machinesReady: true,
      runId: "dimp_1",
      inFlight: true,
    }),
    ["review"],
  );
});

test("Done is the machine changing hands, not the report", () => {
  const at = { mode: "clean" as const, reportDone: true };
  assert.equal(stepReachable("done", { ...NOTHING, ...at }), false);
  assert.ok(stepReachable("done", { ...NOTHING, ...at, takeoverDone: true }));
  assert.ok(
    stepReachable("done", { ...NOTHING, isTakeover: false, reportDone: true }),
  );
});

test("off a takeover the report leaves Review behind", () => {
  const at = { plan: true, machinesReady: true, reportDone: true };
  assert.equal(
    stepReachable("review", { ...NOTHING, ...at, isTakeover: false }),
    false,
  );
  assert.ok(stepReachable("review", { ...NOTHING, ...at, mode: "migrate" }));
});

test("People opens on a reload with no plan", () => {
  assert.ok(
    stepReachable("people", {
      ...NOTHING,
      isTakeover: false,
      reportDone: true,
      showPeople: true,
    }),
  );
});

test("an empty People step is hidden, unreachable and skipped after the report", () => {
  for (const isTakeover of [false, true]) {
    assert.ok(
      !stepsFor(t, false, isTakeover).some((step) => step.id === "people"),
    );
    assert.equal(
      stepReachable("people", { ...NOTHING, isTakeover, reportDone: true }),
      false,
    );
    assert.equal(
      stepAfterReport(false, isTakeover),
      isTakeover ? "takeover" : "done",
    );
    assert.equal(stepAfterReport(true, isTakeover), "people");
  }
});

test("the source stays open until a run exists", () => {
  const at = { ...NOTHING, isTakeover: false, mode: "migrate" as const };
  assert.ok(stepReachable("source", at));
  assert.equal(stepReachable("source", { ...at, runId: "dimp_1" }), false);
  assert.equal(stepReachable("source", NOTHING), false);
});

test("a move's Review waits for its preview, not a plan", () => {
  const at = { ...NOTHING, isTakeover: false, path: "move" as const };
  assert.equal(stepReachable("review", { ...at, plan: true }), false);
  assert.ok(stepReachable("review", { ...at, movePreview: true }));
});

test("the choice is gone once a run exists", () => {
  assert.equal(
    stepReachable("choose", { ...NOTHING, mode: "migrate", runId: "dimp_1" }),
    false,
  );
});

const REVIEW = {
  running: false,
  runId: null as string | null,
  failure: null as string | null,
  report: false,
  plan: true,
};

test("Review shows the plan until something is started", () => {
  assert.equal(reviewShows(REVIEW), "plan");
  assert.equal(reviewShows({ ...REVIEW, plan: false }), null);
});

test("a run this tab cannot see yet still owns Review", () => {
  assert.equal(reviewShows({ ...REVIEW, running: true }), "moving");
  assert.equal(reviewShows({ ...REVIEW, runId: "dimp_1" }), "moving");
});

test("a start that was refused says so rather than re-offering itself", () => {
  assert.equal(reviewShows({ ...REVIEW, failure: "nope" }), "moving");
});

test("the report wins over the run that produced it", () => {
  assert.equal(
    reviewShows({ ...REVIEW, runId: "dimp_1", report: true }),
    "report",
  );
});

test("a single item needing a person is not plural", () => {
  assert.equal(needsYou(t, 1), "1 needs you");
  assert.equal(needsYou(t, 0), "0 need you");
  assert.equal(needsYou(t, 3), "3 need you");
});

test("the summary leads with what keeps an app from running", () => {
  const said = (r: Parameters<typeof reportBadges>[1]) =>
    reportBadges(t, r).map((b) => b.label);
  assert.deepEqual(
    said({ created: 4, skipped: 1, failed: 1, manual: 12, blocking: 2 }),
    ["2 need you", "1 failed", "4 created", "1 already here", "12 notes"],
  );
  assert.deepEqual(
    said({ created: 3, skipped: 0, failed: 0, manual: 1, blocking: 0 }),
    ["3 created", "1 note"],
    "information alone never reads as needing you",
  );
});

test("the log groups what blocks an app apart from information", () => {
  assert.equal(reportLevel({ outcome: "manual", blocking: true }), "blocking");
  assert.equal(
    reportLevel({ outcome: "unsupported", blocking: true }),
    "blocking",
  );
  assert.equal(reportLevel({ outcome: "manual", blocking: false }), "manual");
  assert.equal(reportLevel({ outcome: "failed", blocking: false }), "failed");
  assert.equal(reportLevel({ outcome: "something-new" }), "manual");
});

test("a source with no machines to install on goes straight to Review", () => {
  assert.equal(stepAfterScan([{ servers: [] }, { servers: [] }]), "review");
  assert.equal(stepAfterScan([{ servers: [] }, { servers: [{}] }]), "install");
});

test("a past run shows one state: the worst thing about it, else Done", () => {
  const said = (status: string, blocking = 0, failed = 0) =>
    runOutcome(t, { status, blocking, failed }).label;
  assert.equal(said("running", 2, 3), "Running");
  assert.equal(said("done", 1, 2), "Needs you");
  assert.equal(said("done", 0, 2), "2 failed");
  assert.equal(said("failed"), "Failed");
  assert.equal(said("stopped"), "Stopped");
  assert.equal(said("reverted", 1, 1), "Undone");
  assert.equal(said("reverted"), "Undone");
  assert.equal(said("partly-reverted", 0, 2), "Partly undone");
  assert.equal(said("done"), "Done");
});
