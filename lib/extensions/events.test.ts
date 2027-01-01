import assert from "node:assert/strict";
import { test } from "node:test";

import { EVENTS } from "@deplocloud/sdk/manifest";

import { ALL_ALERTS } from "../types/notification";
import { alertsOf, EVENT_OF, STATE_EVENTS } from "./events";

test("every event of the SDK is one alert of Deplo or a change of state, and only a few alerts are no event", () => {
  const own = [
    "store_app_updated",
    "store_app_update_failed",
    "extension_paused",
    "extension_log_full",
    "start_given_up",
  ];
  const heard = ALL_ALERTS.filter((a) => !own.includes(a));
  for (const a of own) assert.equal(EVENT_OF[a as keyof typeof EVENT_OF], null);
  assert.deepEqual(
    [...heard.map((a) => EVENT_OF[a]), ...STATE_EVENTS].sort(),
    [...EVENTS].sort(),
  );
  assert.deepEqual(alertsOf([...EVENTS]), heard);
  assert.deepEqual(alertsOf(["login.failed"]), ["failed_logins"]);
});
