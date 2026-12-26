import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { Backup } from "@/lib/types/backup";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BackupsStat } from "./database-stats";

const text = (enabled: boolean) =>
  renderToStaticMarkup(
    withIntl(
      createElement(
        TooltipProvider,
        null,
        createElement(BackupsStat, {
          summary: {
            schedules: [
              {
                id: "bk_1",
                schedule: "0 3 * * *",
                timezone: "UTC",
                enabled,
              } as Backup,
            ],
            lastRunAt: null,
            lastStatus: null,
          },
        }),
      ),
    ),
  );

test("a schedule that is off does not read as a backup to come", () => {
  assert.match(text(true), /03:00/);
  assert.doesNotMatch(text(false), /03:00/);
  assert.match(text(false), /No schedule/);
});
