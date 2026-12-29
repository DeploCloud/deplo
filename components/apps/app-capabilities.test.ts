import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { TooltipProvider } from "@/components/ui/tooltip";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { AppCapabilitiesProvider } from "./app-capabilities";
import { AppLifecycleButtons } from "./app-lifecycle";
import { RedeployButton } from "./redeploy-button";

const header = (readOnly: boolean) =>
  renderToStaticMarkup(
    withIntl(
      createElement(
        AppRouterContext.Provider,
        { value: {} as never },
        createElement(
          PathnameContext.Provider,
          { value: "/acme/apps/web" },
          createElement(
            TooltipProvider,
            null,
            createElement(
              AppCapabilitiesProvider,
              {
                capabilities: ["deploy_apps", "control_apps"],
                readOnly,
              } as ComponentProps<typeof AppCapabilitiesProvider>,
              createElement(AppLifecycleButtons, {
                appId: "prj_web",
                status: "idle",
              }),
              createElement(RedeployButton, { appId: "prj_web", slug: "web" }),
            ),
          ),
        ),
      ),
    ),
  );

// DEP-279: every action is refused while suspended, so none is drawn, not even disabled.
test("a suspended App's header draws no Start, Reload or Redeploy", () => {
  assert.match(header(false), /Start/);
  assert.match(header(false), /Redeploy/);
  assert.equal(header(true), "");
});
