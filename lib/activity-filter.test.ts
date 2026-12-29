import { test } from "node:test";
import assert from "node:assert/strict";
import { createFormatter, createTranslator } from "next-intl";

import {
  EMPTY_ACTIVITY_PARAMS,
  activityCountWindow,
  activityCountWindowLabel,
  activityHref,
  parseActivityParams,
  scopedActivityFilter,
  type ActivityParams,
} from "./activity-filter";
import { messagesFor } from "./i18n/catalog";

const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "monitoring.activity",
});
const format = createFormatter({ locale: "en", onError: () => {} });

const NOW = Date.parse("2026-08-31T00:00:00.000Z");
const params = (p: Partial<ActivityParams>): ActivityParams => ({
  ...EMPTY_ACTIVITY_PARAMS,
  ...p,
});

test("no dates picked: the counts fall back to 30 days", () => {
  assert.deepEqual(activityCountWindow(EMPTY_ACTIVITY_PARAMS, NOW), {
    from: "2026-08-01T00:00:00.000Z",
  });
  assert.equal(
    activityCountWindowLabel(t, format, EMPTY_ACTIVITY_PARAMS),
    "Last 30 days",
  );
});

test("a picked range wins, and says its own name", () => {
  const p = params({ range: "7d" });
  assert.deepEqual(activityCountWindow(p, NOW), {
    from: "2026-08-24T00:00:00.000Z",
  });
  assert.equal(activityCountWindowLabel(t, format, p), "Last 7 days");
});

test("a custom range wins even when only one end is set", () => {
  const both = params({ from: "2026-08-01", to: "2026-08-15" });
  assert.deepEqual(activityCountWindow(both, NOW), {
    from: "2026-08-01T00:00:00.000Z",
    to: "2026-08-16T00:00:00.000Z",
  });
  assert.equal(activityCountWindowLabel(t, format, both), "Aug 1 - Aug 15");

  const until = params({ to: "2026-08-15" });
  assert.deepEqual(activityCountWindow(until, NOW), {
    from: undefined,
    to: "2026-08-16T00:00:00.000Z",
  });
  assert.equal(activityCountWindowLabel(t, format, until), "Until Aug 15");
  assert.equal(
    activityCountWindowLabel(t, format, params({ from: "2026-08-01" })),
    "Since Aug 1",
  );
});

test("a person's own page ignores an actor picked in the URL", () => {
  const p = params({
    actorUserIds: ["usr_someone_else"],
    types: ["deployment"],
    resourceIds: ["prj_1"],
    range: "7d",
  });
  assert.deepEqual(
    scopedActivityFilter(p, { kind: "actor", userId: "usr_ada" }, NOW),
    {
      actorUserIds: ["usr_ada"],
      types: ["deployment"],
      resourceIds: ["prj_1"],
      extensions: [],
      runs: false,
      from: "2026-08-24T00:00:00.000Z",
    },
  );
});

test("a resource's own tab ignores a resource picked in the URL", () => {
  const p = params({ actorUserIds: ["usr_ada"], resourceIds: ["prj_other"] });
  assert.deepEqual(
    scopedActivityFilter(p, { kind: "resource", resourceId: "prj_1" }, NOW),
    {
      actorUserIds: ["usr_ada"],
      types: [],
      resourceIds: ["prj_1"],
      extensions: [],
      runs: false,
      from: undefined,
      to: undefined,
    },
  );
});

test("an extension's own tab ignores an extension picked in the URL, and can show what it did with no team", () => {
  const p = params({ extensions: ["other"], instance: true });
  const own = scopedActivityFilter(p, { kind: "extension", slug: "up" }, NOW);
  assert.deepEqual([own.extensions, own.instance], [["up"], true]);
  const app = scopedActivityFilter(p, { kind: "resource", resourceId: "a" });
  assert.equal(app.instance, undefined);
});

test("a base that is a tab keeps its query", () => {
  const p = params({ types: ["deployment"] });
  assert.equal(
    activityHref(p, "/settings/members/u1?tab=activity"),
    "/settings/members/u1?tab=activity&event=deployment",
  );
  assert.equal(
    activityHref(EMPTY_ACTIVITY_PARAMS, "/settings/members/u1?tab=activity"),
    "/settings/members/u1?tab=activity",
  );
});

test("a day that does not exist is no filter", () => {
  for (const day of ["2026-99-99", "2026-02-31", "0000-01-01", "9999-12-31"]) {
    const p = parseActivityParams({ from: day, to: day });
    assert.deepEqual([p.from, p.to], ["", ""], day);
  }
  assert.equal(parseActivityParams({ to: "2028-02-29" }).to, "2028-02-29");
});

test("what extensions ran is a list of its own, and an old link still finds it", () => {
  const runs = parseActivityParams({ view: "extensions", event: "app" });
  assert.equal(runs.view, "extensions");
  assert.deepEqual(runs.types, []);
  assert.equal(activityHref(runs), "/activity?view=extensions");
  assert.equal(
    scopedActivityFilter(runs, { kind: "resource", resourceId: "a" }).runs,
    "only",
  );
  for (const old of [{ extension: "uptime" }, { event: "extension" }])
    assert.equal(parseActivityParams(old).view, "extensions");
  assert.equal(parseActivityParams({ event: "app" }).view, "team");
});
