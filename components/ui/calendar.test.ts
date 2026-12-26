import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import { Calendar } from "./calendar";

test("the calendar names its months in the reader's language", () => {
  const month = createElement(Calendar, { defaultMonth: new Date(2026, 11) });
  assert.match(renderToStaticMarkup(withIntl(month)), /December 2026/);
  assert.match(renderToStaticMarkup(withIntl(month, "de")), /Dezember 2026/);
});
