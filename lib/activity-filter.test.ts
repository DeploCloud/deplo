import { test } from "node:test";
import assert from "node:assert/strict";
import { createTranslator } from "next-intl";

import {
  EMPTY_ACTIVITY_PARAMS,
  activityCountWindow,
  activityCountWindowLabel,
  activityHref,
  scopedActivityFilter,
  type ActivityParams,
} from "./activity-filter";
import { messagesFor } from "./i18n/catalog";

const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "monitoring.activity",
});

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
    activityCountWindowLabel(t, EMPTY_ACTIVITY_PARAMS),
    "Last 30 days",
  );
});

test("a picked range wins, and says its own name", () => {
  const p = params({ range: "7d" });
  assert.deepEqual(activityCountWindow(p, NOW), {
    from: "2026-08-24T00:00:00.000Z",
  });
  assert.equal(activityCountWindowLabel(t, p), "Last 7 days");
});

test("a custom range wins even when only one end is set", () => {
  const both = params({ from: "2026-08-01", to: "2026-08-15" });
  assert.deepEqual(activityCountWindow(both, NOW), {
    from: "2026-08-01T00:00:00.000Z",
    to: "2026-08-16T00:00:00.000Z",
  });
  assert.equal(activityCountWindowLabel(t, both), "1 Aug - 15 Aug");

  const until = params({ to: "2026-08-15" });
  assert.deepEqual(activityCountWindow(until, NOW), {
    from: undefined,
    to: "2026-08-16T00:00:00.000Z",
  });
  assert.equal(activityCountWindowLabel(t, until), "Until 15 Aug");
  assert.equal(
    activityCountWindowLabel(t, params({ from: "2026-08-01" })),
    "Since 1 Aug",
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
      from: undefined,
      to: undefined,
    },
  );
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
