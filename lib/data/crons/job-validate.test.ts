import { test } from "node:test";
import assert from "node:assert/strict";

import { runWithLocale } from "../../i18n/request-locale";
import { buildPatch } from "./job-validate";

test("a cron job refusal reads in the panel's language and keeps English as its message", () => {
  runWithLocale("it", () => {
    assert.throws(() => buildPatch({ name: " " }), {
      name: "UserError",
      message: "Give the cron job a name",
      localized: "Dai un nome al cron job",
    });
    assert.throws(
      () => buildPatch({ timeoutSeconds: 86_400, maxAttempts: 2 }),
      {
        message:
          "2 attempts of 1440 minutes could run for 48 hours. Lower the timeout or the attempts so they fit in 24 hours.",
        localized:
          "2 tentativi da 1440 minuti potrebbero durare 48 ore. Abbassa il timeout o i tentativi per stare nelle 24 ore.",
      },
    );
  });
});
