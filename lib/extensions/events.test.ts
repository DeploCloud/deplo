import assert from "node:assert/strict";
import { test } from "node:test";

import { EVENTS } from "@deplocloud/sdk/manifest";

import { ALL_ALERTS } from "../types/notification";
import { alertsOf, EVENT_OF } from "./events";

test("every event of the SDK is one alert of Deplo, and only a paused extension is no event", () => {
  const heard = ALL_ALERTS.filter((a) => a !== "extension_paused");
  assert.equal(EVENT_OF.extension_paused, null);
  assert.deepEqual(heard.map((a) => EVENT_OF[a]).sort(), [
    ...[...EVENTS].sort(),
  ]);
  assert.deepEqual(alertsOf([...EVENTS]), heard);
  assert.deepEqual(alertsOf(["login.failed"]), ["failed_logins"]);
});
