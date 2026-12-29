import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import { EnvRowsEditor } from "./env-rows-editor";

for (const masked of [false, true])
  test(`a ${masked ? "secret" : "plain"} value with line breaks is shown in a field that keeps them`, () => {
    const html = renderToStaticMarkup(
      withIntl(
        createElement(EnvRowsEditor, {
          rows: [{ key: "TLS_KEY", value: "first\nsecond" }],
          onChange: () => {},
          masked,
        }),
      ),
    );
    assert.match(html, /<textarea[^>]*>first\nsecond<\/textarea>/);
    assert.equal(html.includes("-webkit-text-security:disc"), masked);
  });
