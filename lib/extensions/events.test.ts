import assert from "node:assert/strict";
import { test } from "node:test";

import { EVENTS } from "@deplocloud/sdk/manifest";

import { ALL_ALERTS } from "../types/notification";
import { alertsOf, EVENT_OF } from "./events";

test("every event of the SDK is one alert of Deplo, and only a few alerts are no event", () => {
  // team_usage_high gets its SDK event with the hosting extension.
  const own = [
    "team_usage_high",
    "extension_paused",
    "extension_log_full",
    "ip_ports_not_moved",
    "start_given_up",
  ];
  const heard = ALL_ALERTS.filter((a) => !own.includes(a));
  for (const a of own) assert.equal(EVENT_OF[a as keyof typeof EVENT_OF], null);
  assert.deepEqual(heard.map((a) => EVENT_OF[a]).sort(), [
    ...[...EVENTS].sort(),
  ]);
  assert.deepEqual(alertsOf([...EVENTS]), heard);
  assert.deepEqual(alertsOf(["login.failed"]), ["failed_logins"]);
});
