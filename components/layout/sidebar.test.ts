import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { TooltipProvider } from "@/components/ui/tooltip";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { ExtensionPagesProvider } from "./extension-pages";
import { Sidebar } from "./sidebar";
import { SidebarProvider } from "./sidebar-state";

const HOSTING = "/extensions/hosting";
const pages = [{ path: "/", title: "Overview", href: HOSTING, iconUrl: null }];
const hosting = { installationId: "inst_1", slug: "hosting", name: "Hosting" };

const settingsLinks = (pathname: string, teamHref: string) => {
  const area = {
    instancePages: [{ ...hosting, iconUrl: null, profile: true, pages }],
    teamHref,
  };
  const sidebar = h(SidebarProvider, null, h(Sidebar, { search: false }));
  const html = renderToStaticMarkup(
    withIntl(
      h(
        PathnameContext.Provider,
        { value: pathname },
        h(
          TooltipProvider,
          null,
          h(
            AppRouterContext.Provider,
            { value: {} as AppRouterInstance },
            h(ExtensionPagesProvider, { ...area, children: sidebar }),
          ),
        ),
      ),
    ),
  );
  return html.match(/href="[^"]*\/settings"/g)?.length ?? 0;
};

test("Hosting's own menu leads to Settings, so the footer does not repeat it", () => {
  assert.equal(settingsLinks("/acme", ""), 1);
  assert.equal(settingsLinks(HOSTING, "/acme"), 1);
});
