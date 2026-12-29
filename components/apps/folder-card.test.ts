import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { TooltipProvider } from "@/components/ui/tooltip";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { FolderCard } from "./folder-card";

const card = (capabilities: string[]) =>
  renderToStaticMarkup(
    withIntl(
      createElement(
        AppRouterContext.Provider,
        { value: {} as never },
        createElement(
          PathnameContext.Provider,
          { value: "/acme" },
          createElement(
            TooltipProvider,
            null,
            createElement(FolderCard, {
              folder: {
                id: "fld_1",
                name: "Clients",
                appCount: 0,
                capabilities,
              },
            }),
          ),
        ),
      ),
    ),
  );

test("a folder's menu shows to whoever may rename or delete it", () => {
  for (const cap of ["organize_folders", "delete_folders"])
    assert.match(card(["view", cap]), /aria-haspopup="menu"/, cap);
  assert.doesNotMatch(card(["view"]), /aria-haspopup="menu"/);
});
