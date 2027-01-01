import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { DisplayStatus } from "@/lib/apps/display-status";
import { StatusIndicator } from "./status-renderer";

const words = (status: DisplayStatus) =>
  renderToStaticMarkup(
    withIntl(
      createElement(
        TooltipProvider,
        null,
        createElement(StatusIndicator, { status, detail: null }),
      ),
    ),
  ).replace(/<[^>]*>/g, "");

test("a healthy App is a dot, and one in trouble says so in words", () => {
  assert.equal(words("active"), "");
  assert.equal(words("not_deployed"), "");
  for (const status of ["error", "stopped", "building"] as DisplayStatus[])
    assert.notEqual(words(status), "", status);
});
