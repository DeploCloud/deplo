import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";

import { messagesFor } from "@/lib/i18n/catalog";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { UpdateGraphic } from "./update-graphic";
import {
  checkDue,
  GLOBE_REST,
  type GlobeState,
  heroState as hero,
  GLOBE_DONE,
  updateProgress,
} from "./deplo-updates-state";
import { RefusedUpdateNotice } from "./deplo-updates-tab";
import type { FleetSummary } from "./fleet-agents";

const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "platform.updates.hero",
});
const heroState = (input: Parameters<typeof hero>[1]) => hero(t, input);

const fleet = (over: Partial<FleetSummary> = {}): FleetSummary => ({
  expected: "0.5.0",
  minimum: "0.4.0",
  total: 2,
  behind: [],
  updating: false,
  pausedBy: null,
  ...over,
});
const info = (over = {}) => ({
  current: "0.4.0",
  latest: null,
  updateAvailable: false,
  next: null,
  nextIsStop: false,
  stop: null,
  publishedAt: null,
  canary: false,
  ...over,
});
const base = {
  version: "0.4.0",
  updating: null,
  stalled: false,
  manual: null,
  error: null,
};
const behind = (failed: boolean) => ({
  id: "s1",
  name: "edge-1",
  version: "0.4.0",
  reach: "usable" as const,
  update: failed
    ? {
        running: false,
        failed: true,
        gaveUp: false,
        attempts: 1,
        failure: "no_return",
        lastError: "did not come back",
        firstFailedAt: null,
        nextRetryAt: null,
      }
    : null,
});

test("one answer for the panel and the fleet: all current reads up to date", () => {
  const hero = heroState({ ...base, info: info(), fleet: fleet() });
  assert.deepEqual(hero, {
    tone: "ok",
    title: "Deplo is up to date",
    line: "You're on v0.4.0.",
    globe: { at: GLOBE_DONE },
  });
});

test("a new version outranks servers still catching up", () => {
  const hero = heroState({
    ...base,
    info: info({ latest: "v0.5.0", next: "v0.5.0", updateAvailable: true }),
    fleet: fleet({ behind: [behind(false)] }),
  });
  assert.equal(hero.title, "Deplo v0.5.0 is available");
});

const STOP_REASON =
  "Deplo v0.7.0 has to come after v0.6.0, so Update installs v0.6.0 first.";

test("an update stop is offered as the update, and the line says why", () => {
  const hero = heroState({
    ...base,
    info: info({
      latest: "v0.7.0",
      next: "v0.6.0",
      nextIsStop: true,
      updateAvailable: true,
      stop: { version: "v0.6.0", reason: STOP_REASON, waiting: false },
    }),
    fleet: fleet(),
  });
  assert.deepEqual(hero, {
    tone: "new",
    title: "Deplo v0.6.0 is available",
    line: STOP_REASON,
  });
});

test("on the stop, the newer release is on its way, ahead of servers catching up", () => {
  const reason =
    "Deplo v0.7.0 becomes available once v0.6.0 has finished getting ready.";
  const hero = heroState({
    ...base,
    info: info({
      latest: "v0.7.0",
      stop: { version: "v0.6.0", reason, waiting: true },
    }),
    fleet: fleet({ behind: [behind(false)] }),
  });
  assert.deepEqual(hero, {
    tone: "busy",
    title: "Getting ready for the next update",
    line: reason,
  });
});

test("on the stop before any newer release, the next update is what it gets ready for", () => {
  const reason =
    "The next update waits until every server has connected to Deplo.";
  const hero = heroState({
    ...base,
    version: "0.6.0",
    info: info({
      current: "0.6.0",
      latest: "v0.6.0",
      stop: { version: "v0.6.0", reason, waiting: true },
    }),
    fleet: fleet(),
  });
  assert.deepEqual(hero, {
    tone: "busy",
    title: "Getting ready for the next update",
    line: reason,
  });
});

test("an instance past a stop it never passed is told why nothing is offered", () => {
  const reason =
    "Deplo v0.7.0 has to come after v0.6.0, which this instance skipped.";
  const hero = heroState({
    ...base,
    info: info({
      latest: "v0.7.0",
      stop: { version: "v0.6.0", reason, waiting: false },
    }),
    fleet: fleet(),
  });
  assert.deepEqual(hero, {
    tone: "warn",
    title: "Deplo v0.7.0 can't be installed yet",
    line: reason,
  });
});

test("a developer build with the mode off is told how to get newer commits", () => {
  const stopped = {
    ...base,
    devBuild: true,
    fleet: fleet(),
    info: info({
      latest: "v0.9.2",
      stop: { version: "v0.9.2", reason: "older database", waiting: false },
    }),
  };
  const hero = heroState(stopped);
  assert.equal(hero.title, "Turn on developer mode to get new commits");
  assert.match(hero.line, /About Deplo ten times/);
  const on = { ...stopped, info: { ...stopped.info, devBranch: "canary" } };
  assert.equal(heroState(on).line, "older database");
});

test("a server behind is progress; a failed one needs attention", () => {
  const rolling = heroState({
    ...base,
    info: info(),
    fleet: fleet({ behind: [behind(false)] }),
  });
  assert.equal(rolling.tone, "busy");
  assert.equal(rolling.line, "1 of 2 servers are on the latest version.");
  const stuck = heroState({
    ...base,
    info: info(),
    fleet: fleet({ behind: [behind(true)] }),
  });
  assert.equal(stuck.title, "A server needs attention");
});

const run = (over = {}) => ({
  version: "0.5.0",
  commit: null,
  logPath: "/var/log/deplo-update.log",
  actor: "Alice",
  mine: true,
  stalled: false,
  step: "check" as const,
  startedAt: 0,
  typicalSeconds: 90,
  ...over,
});

test("a stalled self-update names the log, whatever else is true", () => {
  const hero = heroState({
    ...base,
    stalled: true,
    updating: run({ stalled: true }),
    info: info({ latest: "v0.5.0", updateAvailable: true }),
    fleet: fleet(),
  });
  assert.equal(hero.tone, "warn");
  assert.match(hero.line, /deplo-update\.log/);
});

test("another admin's update says who started it; your own does not", () => {
  const line = (over: object) =>
    heroState({ ...base, updating: run(over), info: info(), fleet: fleet() })
      .line;
  assert.equal(line({}), "Checking the server.");
  assert.equal(
    line({ step: "start" }),
    "Starting the new version. This page reloads itself when Deplo is back.",
  );
  assert.match(line({ mine: false }), /^Alice started it\. /);
  assert.match(line({ mine: false, actor: null }), /^An automatic update\. /);
});

test("the globe follows the update step by step, and marks the one it stopped at", () => {
  const globe = (over: object) =>
    heroState({ ...base, info: info(), fleet: fleet(), ...over }).globe;
  const at = (over: object) => globe({ updating: run(over) })?.at;
  const release = ["check", "backup", "download", "restart", "start"];
  assert.deepEqual(
    release.map((step) => at({ step })),
    [0, 1, 2, 3, 4],
  );
  const commit = ["build", "check", "backup", "restart", "start"];
  assert.deepEqual(
    commit.map((step) => at({ step, commit: "abc1234" })),
    [0, 1, 2, 3, 4],
  );
  assert.deepEqual(globe({ fleet: fleet({ behind: [behind(false)] }) }), {
    at: 5,
  });
  assert.deepEqual(globe({ fleet: fleet({ behind: [behind(true)] }) }), {
    at: 5,
    failed: true,
  });
  assert.deepEqual(
    globe({ stalled: true, updating: run({ stalled: true, step: "backup" }) }),
    { at: 1, failed: true },
  );
  const offer = { latest: "v0.5.0", next: "v0.5.0", updateAvailable: true };
  assert.equal(globe({ info: info(offer) }), undefined, "nothing tried yet");
  const refused = { version: "v0.5.0", reason: "It did not start.", at: null };
  assert.deepEqual(
    globe({
      info: info({
        ...offer,
        lastRefusedUpdate: { ...refused, step: "start" },
      }),
    }),
    { at: 4, failed: true },
  );
});

test("the globe runs its light only on the step under way", () => {
  const draw = (state: GlobeState) =>
    renderToStaticMarkup(withIntl(createElement(UpdateGraphic, state)));
  const lights = (html: string) => html.split('data-move="light"').length - 1;
  assert.equal(lights(draw(GLOBE_REST)), 0);
  assert.equal(lights(draw({ at: 2 })), 1);
  assert.equal(lights(draw({ at: 2, failed: true })), 0);
  assert.equal(lights(draw({ at: GLOBE_DONE })), 1);
});

test("an update the installer rolled back is named with its reason", () => {
  const reason =
    "Deplo v0.7.0 has to come after v0.6.0. Update to v0.6.0 first and let it finish getting ready.";
  const text = (version: string | null) =>
    renderToStaticMarkup(
      withIntl(
        createElement(RefusedUpdateNotice, {
          refused: { version, reason, at: "2026-10-27T14:00:05Z", step: null },
        }),
      ),
    ).replace(/<[^>]+>/g, " ");
  assert.match(text("v0.7.0"), /The update to Deplo v0\.7\.0 did not install/);
  assert.ok(text("v0.7.0").includes(reason));
  assert.match(text(null), /An update did not install/);
});

test("developer mode says what it found on its branch when there is nothing newer", () => {
  const dev = (devNewest: string | null) =>
    heroState({
      ...base,
      commit: "a".repeat(40),
      info: info({ canary: true, devBranch: "canary", devNewest }),
      fleet: fleet(),
    }).line;
  assert.equal(dev("a".repeat(40)), "v0.4.0, the latest on canary.");
  assert.equal(dev(null), "v0.4.0. Nothing to install on canary yet.");
  assert.equal(dev("b".repeat(40)), "v0.4.0, ahead of canary.");
});

test("a visit checks by itself only once Check now is out of its cooldown", () => {
  const now = Date.parse("2026-12-06T10:00:00Z");
  const at = (retryAt: string | null) => checkDue(info({ retryAt }), now);
  assert.equal(at(null), true);
  assert.equal(at("2026-12-06T09:59:00Z"), true);
  assert.equal(at("2026-12-06T10:00:30Z"), false);
  assert.equal(checkDue(null, now), false);
});

test("the bar follows the clock inside the step the update is at", () => {
  const at = (step: "build" | "check" | "backup" | "start", seconds: number) =>
    updateProgress(
      { commit: "abc1234", step, startedAt: 0, typicalSeconds: 100 },
      seconds * 1000,
    );
  assert.deepEqual(at("build", 0), { percent: 0, secondsLeft: 100 });
  assert.deepEqual(at("build", 45), { percent: 45, secondsLeft: 55 });
  assert.equal(at("build", 300).percent, 68, "a slow build waits at its end");
  assert.equal(at("backup", 10).percent, 72, "a fast one jumps ahead");
  assert.equal(at("start", 300).percent, 99, "never done before it is");
  assert.equal(
    updateProgress(
      { commit: null, step: "check", startedAt: 0, typicalSeconds: 100 },
      5000,
    ).percent,
    5,
    "a release starts with the check",
  );
});
