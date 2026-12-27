import { test } from "node:test";
import assert from "node:assert/strict";

import { withFresh } from "./activity-feed";
import type { ActivityItem } from "./activity-timeline";

const rows = (...ids: number[]) =>
  ids.map((id) => ({ id: `act_${id}`, message: "old" }) as ActivityItem);
const ids = (feed: { items: ActivityItem[] }) =>
  feed.items.map((i) => Number(i.id.slice(4)));

test("a refresh puts the new rows on top and keeps the older pages", () => {
  const loaded = { items: rows(5, 4, 3, 2, 1), done: true };
  const page = rows(6, 5, 4).map((i) => ({ ...i, message: "new" }));
  const feed = withFresh(loaded, page, 3);
  assert.deepEqual(ids(feed), [6, 5, 4, 3, 2, 1]);
  assert.equal(feed.done, true);
  assert.equal(feed.items[1].message, "new", "a row that changed is redrawn");
});

test("more new rows than a page start the list again, with no gap", () => {
  const loaded = { items: rows(3, 2, 1), done: true };
  const feed = withFresh(loaded, rows(9, 8, 7), 3);
  assert.deepEqual(ids(feed), [9, 8, 7]);
  assert.equal(feed.done, false);
});

test("the first rows of an empty list show up, and an emptied list empties", () => {
  const first = withFresh({ items: [], done: true }, rows(1), 3);
  assert.deepEqual([ids(first), first.done], [[1], true]);
  const none = withFresh({ items: rows(1), done: true }, [], 3);
  assert.deepEqual([ids(none), none.done], [[], true]);
});
