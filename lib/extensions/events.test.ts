import assert from "node:assert/strict";
import { test } from "node:test";

import { EVENTS } from "@deplocloud/sdk/manifest";

import { ALL_ALERTS } from "../types/notification";
import { alertsOf, EVENT_OF } from "./events";

test("every event of the SDK is one alert of Deplo, and only the extensions' own alerts are no event", () => {
  const own = ["extension_paused", "extension_log_full"];
  const heard = ALL_ALERTS.filter((a) => !own.includes(a));
  for (const a of own) assert.equal(EVENT_OF[a as keyof typeof EVENT_OF], null);
  assert.deepEqual(heard.map((a) => EVENT_OF[a]).sort(), [
    ...[...EVENTS].sort(),
  ]);
  assert.deepEqual(alertsOf([...EVENTS]), heard);
  assert.deepEqual(alertsOf(["login.failed"]), ["failed_logins"]);
});
