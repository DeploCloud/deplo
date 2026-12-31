import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { createFormatter, createTranslator } from "next-intl";
import { messagesFor } from "@/lib/i18n/catalog";
import { withIntl } from "@/lib/i18n/render-test-helpers";

import { ActivityRow } from "./activity-row";
import {
  ActivityTimeline,
  dayKey,
  dayLabel,
  foldRuns,
} from "./activity-timeline";
import { mentionAt } from "./activity-message";
import { groupByActor, RecentActivity } from "./recent-activity";
import { type ActivityItem } from "./activity-item";
import { clock, stamp } from "./activity-clock";
import { readerIso } from "@/lib/utils";

const format = createFormatter({ locale: "en", onError: () => {} });
const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "monitoring.activity",
});

function row(over: Partial<ActivityItem> & { id: string }): ActivityItem {
  return {
    type: "deployment",
    message: "Deploying docs",
    actor: "IdraDev",
    actorUser: null,
    actorProvider: null,
    createdAt: "2026-08-26T14:32:11.000Z",
    appId: "prj_api",
    databaseId: null,
    cursor: `${over.createdAt ?? "2026-08-26T14:32:11.000Z"}|1`,
    ...over,
  };
}

test("stamp reads the ISO string in UTC, so no clock can disagree with it", () => {
  assert.equal(stamp(format, "2026-08-26T14:32:11.000Z"), "Aug 26, 14:32");
  assert.equal(stamp(format, "2026-01-02T00:05:00.000Z"), "Jan 2, 00:05");
  assert.equal(stamp(format, "2025-12-31T23:59:00.000Z"), "Dec 31, 23:59");
  assert.equal(stamp(format, "not a date"), "");
});

test("mentionAt finds the app's name only as a whole word", () => {
  assert.equal(mentionAt("Deployed api to production", "api"), 9);
  assert.equal(mentionAt("Deployed api-gateway to production", "api"), -1);
  assert.equal(mentionAt("Deployed api-gateway", "api-gateway"), 9);
  assert.equal(mentionAt("Updated build settings", "api"), -1);
});

test("mentionAt skips a bad boundary and takes the next real one", () => {
  assert.equal(mentionAt("api-gateway restarted; api is fine", "api"), 23);
});

test("foldRuns folds a consecutive run by one person into one entry", () => {
  const runs = foldRuns([
    row({ id: "a", createdAt: "2026-08-26T16:00:00.000Z" }),
    row({ id: "b", createdAt: "2026-08-26T15:00:00.000Z" }),
    row({ id: "c", createdAt: "2026-08-26T14:00:00.000Z" }),
  ]);
  assert.equal(runs.length, 1);
  assert.equal(runs[0]!.item.id, "a", "the newest row leads");
  assert.deepEqual(
    runs[0]!.items.map((i) => i.createdAt),
    [
      "2026-08-26T16:00:00.000Z",
      "2026-08-26T15:00:00.000Z",
      "2026-08-26T14:00:00.000Z",
    ],
  );
});

test("foldRuns keeps a different person, message, app or database apart", () => {
  const runs = foldRuns([
    row({ id: "a" }),
    row({ id: "b", actor: "Grace Hopper" }),
    row({ id: "c", message: "Stopping docs" }),
    row({ id: "d", appId: "prj_web" }),
  ]);
  assert.deepEqual(
    runs.map((r) => r.item.id),
    ["a", "b", "c", "d"],
  );
});

test("foldRuns keeps two databases apart under one message", () => {
  const dbRow = (id: string, databaseId: string) =>
    row({
      id,
      type: "database",
      message: "Restarted database db",
      appId: null,
      databaseId,
    });
  const runs = foldRuns([
    dbRow("a", "db_1"),
    dbRow("b", "db_2"),
    dbRow("c", "db_2"),
  ]);
  assert.deepEqual(
    runs.map((r) => [r.item.id, r.items.length]),
    [
      ["a", 1],
      ["b", 2],
    ],
  );
});

test("foldRuns only folds NEIGHBOURS, so the trail keeps its order", () => {
  const runs = foldRuns([
    row({ id: "a" }),
    row({ id: "b", actor: "Grace Hopper" }),
    row({ id: "c" }),
  ]);
  assert.deepEqual(
    runs.map((r) => [r.item.id, r.items.length]),
    [
      ["a", 1],
      ["b", 1],
      ["c", 1],
    ],
  );
});

test("the reader's day starts at the reader's midnight", () => {
  const tz = process.env.TZ;
  process.env.TZ = "Europe/Rome";
  try {
    const late = "2026-08-02T22:30:00.000Z";
    assert.equal(dayKey(readerIso(late, true)), "2026-08-03");
    assert.equal(clock(readerIso(late, true)), "00:30");
    assert.equal(readerIso(late, false), late);
    const items = [
      row({ id: "b", createdAt: late }),
      row({ id: "a", createdAt: "2026-08-02T21:30:00.000Z" }),
    ];
    assert.equal(foldRuns(items).length, 1);
    assert.equal(foldRuns(items, true).length, 2);
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});

test("foldRuns never folds across a day heading", () => {
  const runs = foldRuns([
    row({ id: "a", createdAt: "2026-08-27T00:10:00.000Z" }),
    row({ id: "b", createdAt: "2026-08-26T23:50:00.000Z" }),
  ]);
  assert.equal(runs.length, 2, "a run may not span two headings");
  assert.notEqual(
    dayKey(runs[0]!.item.createdAt),
    dayKey(runs[1]!.item.createdAt),
  );
});

test("dayLabel names today, yesterday, then the weekday, in UTC", () => {
  const today = "2026-12-06";
  const label = (key: string, now: string) => dayLabel(t, format, key, now);
  assert.deepEqual(label("2026-12-06", today), ["Today", "December 6"]);
  assert.deepEqual(label("2026-12-05", today), ["Yesterday", "December 5"]);
  assert.deepEqual(label("2026-12-04", today), ["Friday", "December 4"]);
  assert.deepEqual(label("2026-01-01", "2026-01-02"), [
    "Yesterday",
    "January 1",
  ]);
  assert.deepEqual(
    label("2025-12-31", "2026-01-02"),
    ["Wednesday", "December 31, 2025"],
    "another year says which",
  );
});

test("clock reads the time of day straight off the ISO string", () => {
  assert.equal(clock("2026-08-26T04:02:11.000Z"), "04:02");
  assert.equal(clock("not a date"), "");
});

test("the Activity page puts the time beside the name, not at the far edge", () => {
  const html = renderToStaticMarkup(
    withIntl(createElement(ActivityRow, { item: row({ id: "a" }) })),
  );
  const header =
    /<p class="[^"]*min-h-8[^"]*">(.*?)<\/p>/.exec(html)?.[1] ?? "";
  assert.match(header, /· 14:32/, "the time sits in the header line");
  assert.doesNotMatch(html, /justify-between/);
  assert.match(
    html,
    /max-w-lg text-sm text-balance/,
    "a long message wraps evenly",
  );
});

function headerClass(item: ActivityItem, repeats?: ActivityItem[]): string {
  const html = renderToStaticMarkup(
    withIntl(createElement(ActivityRow, { item, repeats })),
  );
  return (
    /<(?:p|span) class="(flex min-h-8 flex-wrap[^"]*)"/.exec(html)?.[1] ?? ""
  );
}

test("the header line is the same height folded, unfolded or alone", () => {
  const one = headerClass(row({ id: "a" }));
  const run = headerClass(row({ id: "b" }), [
    row({ id: "b" }),
    row({ id: "c", createdAt: "2026-08-26T14:30:00.000Z" }),
  ]);
  for (const cls of [one, run]) {
    assert.match(cls, /(^|\s)min-h-8(\s|$)/, `no marker height in "${cls}"`);
    assert.match(cls, /(^|\s)content-center(\s|$)/, `not centred in "${cls}"`);
    assert.doesNotMatch(cls, /\[open\]/, `open-conditional geometry: "${cls}"`);
  }
});

const card = (items: ActivityItem[]) =>
  renderToStaticMarkup(
    createElement(
      PathnameContext.Provider,
      { value: "/acme" },
      withIntl(createElement(RecentActivity, { items })),
    ),
  );

test("the Overview card names an actor once for what they did in a row", () => {
  const items = [
    row({ id: "a" }),
    row({ id: "b", message: "Deleted docs", appId: null }),
    row({ id: "c", actor: "Scheduler", message: "Docker cleanup" }),
    row({ id: "d" }),
  ];
  assert.deepEqual(
    groupByActor(items).map((g) => g.map((e) => e.item.id)),
    [["a", "b"], ["c"], ["d"]],
  );
  assert.equal(card(items).split("IdraDev").length - 1, 2);
});

test("the Overview card keeps the same name apart when somebody else acted", () => {
  const groups = groupByActor([
    row({ id: "a" }),
    row({ id: "b", message: "Pushed", actorProvider: "github" }),
    row({ id: "c", message: "Restarted docs", actorExtension: "uptime" }),
  ]);
  assert.equal(groups.length, 3);
});

test("the Overview card counts repeats and keeps a long message on hover", () => {
  const message = `Docker cleanup on eu-main-1 failed: ${"sha256:ce25e092f752 ".repeat(40)}`;
  const html = card([
    row({ id: "a", message, appId: null }),
    row({ id: "b", message, appId: null }),
  ]);
  assert.match(html, /2× · /);
  assert.match(html, /line-clamp-2/);
  assert.ok(html.includes(`title="${message}"`));
});

const run = (over: Partial<NonNullable<ActivityItem["run"]>> = {}) => ({
  trigger: "cron",
  action: "check",
  extensionName: "Uptime",
  iconUrl: null,
  denied: false,
  failure: null,
  error: null,
  label: null,
  changes: [],
  ...over,
});
const ran = (over: Partial<ActivityItem> & { id: string }) =>
  row({
    type: "extension",
    message: "Ran the cron job check",
    actor: "Uptime",
    actorExtension: "uptime",
    appId: null,
    teamId: "team_a",
    run: run(),
    ...over,
  });
const change = (id: string, message: string) => ({
  id,
  message,
  messageKey: null,
  params: {},
  mentionAt: null,
  appId: null,
  databaseId: null,
});
const render = (...items: ActivityItem[]) =>
  renderToStaticMarkup(withIntl(createElement(ActivityTimeline, { items })));

test("a run leads with its extension, and says what started it", () => {
  const alone = render(ran({ id: "a" }));
  assert.match(alone, /Uptime.*Started on its own.*It changed nothing/);
  const click = render(
    ran({
      id: "b",
      actor: "Ada",
      actorUserId: "usr_ada",
      run: run({ trigger: "ui", label: "Check now" }),
    }),
  );
  assert.match(click, /Uptime.*Ada used “Check now”/);
});

test("a refused click says it was denied, apart from one that ran", () => {
  const click = { trigger: "ui", label: "Check now" };
  const denied = ran({ id: "b", run: run({ ...click, denied: true }) });
  assert.match(render(denied), /Denied.*used “Check now”/);
  assert.doesNotMatch(render(denied), /It changed nothing/);
  assert.equal(foldRuns([ran({ id: "a", run: run(click) }), denied]).length, 2);
});

test("a run lists what it changed, and counts what does not fit", () => {
  const many = Array.from({ length: 7 }, (_, i) =>
    change(`c${i}`, `Restarted app ${i}`),
  );
  const html = render(ran({ id: "a", run: run({ changes: many }) }));
  assert.match(html, /Restarted app 4.*and 2 more changes/);
  assert.doesNotMatch(html, /Restarted app 5|It changed nothing/);
});

test("a failed run says why, apart from the ones that worked", () => {
  const failed = ran({
    id: "b",
    run: run({ failure: "timeout", error: "check: no answer" }),
  });
  assert.match(render(failed), /took too long.*check: no answer/);
  assert.equal(foldRuns([ran({ id: "a" }), failed]).length, 2);
  assert.equal(foldRuns([ran({ id: "a" }), ran({ id: "c" })]).length, 1);
  const changed = ran({
    id: "d",
    run: run({ changes: [change("c", "Restarted shop")] }),
  });
  assert.equal(foldRuns([ran({ id: "a" }), changed]).length, 2);
});

test("a folded group starts closed and says its sentence once", () => {
  const html = render(ran({ id: "a" }), ran({ id: "b" }), ran({ id: "c" }));
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert.equal(html.split("Started on its own").length - 1, 1);
  assert.match(html, /3 times/);
});

test("in the log an extension alone goes by its name, marked as one", () => {
  const html = renderToStaticMarkup(
    withIntl(
      createElement(ActivityRow, {
        item: row({ id: "a", actor: "uptime", actorExtension: "uptime" }),
        extensionNames: { uptime: "Uptime" },
      }),
    ),
  );
  assert.match(html, /Uptime.*Extension/);
});
