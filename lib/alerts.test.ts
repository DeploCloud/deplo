import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ALERT_CATEGORIES,
  ALERT_META,
  DEFAULT_ALERTS,
  alertSearchText,
} from "./alerts";
import { ALL_ALERTS, type AlertKey } from "./types/notification";

test("every alert has a label and a one-line description", () => {
  for (const key of ALL_ALERTS) {
    const meta = ALERT_META[key];
    assert.ok(meta, `${key} has no catalog entry`);
    assert.ok(meta.label.length > 0, `${key} has no label`);
    assert.ok(meta.description.length > 0, `${key} has no description`);
    assert.ok(
      !meta.description.includes("…"),
      `${key}'s description uses an ellipsis`,
    );
    assert.ok(
      !/[–—]/.test(`${meta.label}${meta.description}`),
      `${key} uses an en/em dash`,
    );
  }
});

test("every alert is in exactly one category, and no category invents one", () => {
  const seen = new Map<string, string>();
  for (const cat of ALERT_CATEGORIES)
    for (const key of cat.alerts) {
      assert.ok(
        ALL_ALERTS.includes(key),
        `category ${cat.key} lists ${key}, which is not an alert`,
      );
      const already = seen.get(key);
      assert.equal(
        already,
        undefined,
        `${key} is in ${already} and ${cat.key}`,
      );
      seen.set(key, cat.key);
    }
  for (const key of ALL_ALERTS)
    assert.ok(seen.has(key), `${key} is in no category, so nobody can tick it`);
});

test("the picker's order matches the catalog's order", () => {
  const flat = ALERT_CATEGORIES.flatMap((c) => c.alerts);
  assert.deepEqual(flat, ALL_ALERTS);
});

test("the defaults are a real subset of the catalog", () => {
  for (const key of DEFAULT_ALERTS) assert.ok(ALL_ALERTS.includes(key));
  assert.ok(DEFAULT_ALERTS.length > 0, "a fresh team would hear nothing");
  assert.ok(
    DEFAULT_ALERTS.length < ALL_ALERTS.length,
    "everything on by default is the same as no default",
  );
});

test("the search text holds the key, the label and the keywords", () => {
  assert.match(alertSearchText("deployment_failed"), /deployment failed/);
  assert.match(alertSearchText("server_disk_low"), /disk/);
  assert.match(alertSearchText("failed_logins"), /brute force/);
});

test("search text is underscore-free so a typed key still matches", () => {
  const key: AlertKey = "server_disk_low";
  assert.ok(!alertSearchText(key).includes("_"));
  assert.match(alertSearchText(key), /server disk/);
});

test("a cron run lost with its server is a default alert under Cron jobs, found by what happened", () => {
  assert.ok(ALL_ALERTS.includes("cron_run_lost"));
  assert.ok(DEFAULT_ALERTS.includes("cron_run_lost"));
  assert.ok(
    ALERT_CATEGORIES.find((c) => c.key === "crons")?.alerts.includes(
      "cron_run_lost",
    ),
  );
  assert.match(alertSearchText("cron_run_lost"), /server stopped/);
});
