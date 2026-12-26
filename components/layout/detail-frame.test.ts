import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import { DetailFrame } from "./detail-frame";

const ROOT = "/storage/databases/db_1";

/** The sections a phone lists under a database's overview. */
const phoneSections = (capabilities: string[]) =>
  [
    ...renderToStaticMarkup(
      withIntl(
        createElement(
          PathnameContext,
          { value: `/acme${ROOT}` },
          createElement(DetailFrame, {
            header: null,
            mobile: {
              root: ROOT,
              name: "Main",
              parent: { href: "/storage", label: "Storage" },
              capabilities,
            },
            children: null,
          }),
        ),
      ),
    ).matchAll(new RegExp(`href="/acme${ROOT}/([a-z-]+)"`, "g")),
  ].map((m) => m[1]);

test("on a phone a database lists every section its member may open", () => {
  assert.deepEqual(
    phoneSections([
      "view",
      "view_logs",
      "view_metrics",
      "manage_backups",
      "view_activity",
    ]),
    ["logs", "monitoring", "backups", "activity", "settings"],
  );
  assert.deepEqual(phoneSections(["view"]), ["settings"]);
});
