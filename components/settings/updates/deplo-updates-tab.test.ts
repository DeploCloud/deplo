import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { messagesFor } from "@/lib/i18n/catalog";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { renderServerView } from "@/components/servers/server-test-helpers";
import { UpdateHero } from "@/components/settings/updates/update-hero";
import {
  checkDue,
  heroState as hero,
  releaseName,
  updateProgress,
} from "@/components/settings/updates/deplo-updates-state";
import {
  DeploUpdatesTab,
  RefusedUpdateNotice,
} from "@/components/settings/updates/deplo-updates-tab";
import type { FleetSummary } from "@/components/settings/updates/fleet-agents";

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
    label: "Up to date",
    title: "Deplo 0.4",
    named: true,
    mark: "0.4",
    line: "",
  });
});

test("a new version outranks servers still catching up", () => {
  const hero = heroState({
    ...base,
    info: info({ latest: "v0.5.0", next: "v0.5.0", updateAvailable: true }),
    fleet: fleet({ behind: [behind(false)] }),
  });
  assert.equal(hero.label, "New version");
  assert.equal(hero.title, "Deplo 0.5");
  assert.match(hero.line, /^Takes about a minute/);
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
    label: "New version",
    title: "Deplo 0.6",
    named: true,
    mark: "0.6",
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
    label: "Deplo 0.4",
    title: "Getting ready for the next update",
    named: false,
    mark: "0.4",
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
    label: "Deplo 0.6",
    title: "Getting ready for the next update",
    named: false,
    mark: "0.6",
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
    label: "Deplo 0.4",
    title: "Deplo v0.7.0 can't be installed yet",
    named: false,
    mark: "0.4",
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

test("a version is named as people say it", () => {
  assert.deepEqual(releaseName("v1.0.0-rc.8"), {
    name: "1.0",
    pre: { kind: "rc", n: "8" },
  });
  assert.deepEqual(releaseName("0.9.2"), { name: "0.9.2", pre: null });
  assert.equal(releaseName("0.8.4-canary.2").name, "0.8.4");
  assert.equal(releaseName("v2.0.0-beta.1").name, "2.0.0-beta.1");
  const line = (canary: boolean) =>
    heroState({
      ...base,
      version: "1.0.0-rc.8",
      info: info({ canary }),
      fleet: fleet(),
    }).line;
  assert.equal(line(true), "Release candidate 8");
  assert.equal(
    line(false),
    "Release candidate 8. The next stable version shows up here.",
  );
});

test("the hero names what is being installed, a release or a commit", () => {
  const at = (over: object) =>
    heroState({ ...base, updating: run(over), info: info(), fleet: fleet() });
  assert.equal(at({}).title, "Deplo 0.5");
  const commit = at({ commit: "abc1234def" });
  assert.equal(commit.title, "Commit abc1234");
  assert.equal(commit.mark, "abc1234");
});

test("the mark behind the panel is drawn, and left out until it is known", () => {
  const draw = (mark?: string) =>
    renderToStaticMarkup(
      withIntl(createElement(UpdateHero, { mark } as never, "x")),
    );
  assert.match(draw("1.0"), /<text[^>]*>1\.0<\/text>/);
  assert.doesNotMatch(draw(), /<text/);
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
  assert.equal(dev("a".repeat(40)), "The latest on canary.");
  assert.equal(dev(null), "Nothing to install on canary yet.");
  assert.equal(dev("b".repeat(40)), "Ahead of canary.");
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

test("before the first answer the hero names the running version, not an error", () => {
  const hero = heroState({
    ...base,
    info: null,
    pending: true,
    fleet: fleet(),
  });
  assert.equal(hero.label, "Checking");
  assert.equal(hero.title, "Deplo 0.4");
});

test("what to read before updating sits above the version, not under it", () => {
  const html = renderServerView(
    createElement(DeploUpdatesTab, {
      active: false,
      version: "0.4.0",
      fleet: fleet({ pausedBy: "edge-2" }),
      saved: {
        updateInfo: info({
          updateAvailable: true,
          next: "v0.5.0",
          manualUpdate: "Move your proxy to https first.",
        }),
        deploChangelog: { releases: [] },
        deploUpdateLog: [],
      },
      onOpenGeneral() {},
    }),
  );
  const hero = html.indexOf("New version");
  assert.ok(hero > 0);
  for (const text of [
    "Before you update to v0.5.0",
    "Move your proxy to https first.",
    "Updates stopped at edge-2",
  ]) {
    const at = html.indexOf(text);
    assert.ok(at > 0 && at < hero, text);
  }
});
