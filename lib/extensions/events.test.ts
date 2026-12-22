import assert from "node:assert/strict";
import { test } from "node:test";

import { EVENTS } from "@deplocloud/sdk/manifest";

import { ALL_ALERTS } from "../types/notification";
import { alertsOf, EVENT_OF } from "./events";

test("every event of the SDK is one alert of Deplo, and the other way round", () => {
  assert.deepEqual(ALL_ALERTS.map((a) => EVENT_OF[a]).sort(), [
    ...[...EVENTS].sort(),
  ]);
  assert.deepEqual(alertsOf([...EVENTS]), ALL_ALERTS);
  assert.deepEqual(alertsOf(["login.failed"]), ["failed_logins"]);
});
