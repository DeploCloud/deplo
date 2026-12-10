import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HardDrive } from "lucide-react";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import { Strip } from "./frozen-banner";

test("a strip keeps its icon on the text's first line when the text wraps", () => {
  const html = renderToStaticMarkup(
    withIntl(
      createElement(
        PathnameContext.Provider,
        { value: "/acme" },
        createElement(Strip, {
          icon: HardDrive,
          message: "Your team is over its disk, so its Apps were stopped.",
          progressHref: "/settings/resources",
          linkLabel: "See resources",
        }),
      ),
    ),
  );
  const root = html.match(
    /^<div role="status" class="([^"]*)"><svg[^>]*class="([^"]*)"/,
  );
  assert.ok(root, html);
  assert.ok(root[1].split(" ").includes("items-start"));
  assert.ok(!root[1].split(" ").includes("flex-wrap"));
  assert.ok(root[2].split(" ").includes("shrink-0"));
  // Only the text and its link wrap, in a box of their own beside the icon.
  assert.match(
    html,
    /<\/svg><div class="[^"]*flex-wrap[^"]*"><span[^>]*>Your team/,
  );
});
