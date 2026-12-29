import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { TooltipProvider } from "@/components/ui/tooltip";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import type { AppSummary } from "@/lib/data/apps/summary";
import { AppCard } from "./app-card";

const app = (readOnly: boolean, extra: object = {}) =>
  ({
    id: "prj_web",
    name: "web",
    slug: "web",
    source: "docker-image",
    dockerImage: "nginx:alpine",
    repo: null,
    compose: null,
    status: "idle",
    latestDeployment: null,
    productionUrl: null,
    capabilities: ["view"],
    readOnly,
    ...extra,
  }) as unknown as AppSummary;

const card = (readOnly: boolean, view: "grid" | "list", extra?: object) =>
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
            createElement(AppCard, { project: app(readOnly, extra), view }),
          ),
        ),
      ),
    ),
  );

// DEP-279: a suspended App's card says so, in the grid and the list alike.
test("a suspended App's card shows the Suspended badge, not a bare dot", () => {
  for (const view of ["grid", "list"] as const) {
    assert.match(card(true, view), />Suspended</);
    assert.doesNotMatch(card(false, view), /Suspended/);
  }
});

test("an App that deploys its own compose file says so without carrying the file", () => {
  const upload = { source: "upload", dockerImage: null };
  assert.match(
    card(false, "grid", { ...upload, composeStack: true }),
    />Compose app</,
  );
  assert.match(
    card(false, "grid", { ...upload, composeStack: false }),
    />Application</,
  );
});

test("an App's card wears the logo of the host its repo is on", () => {
  const from = (provider: string) =>
    card(false, "grid", {
      source: "git",
      repo: { provider, repo: "dev/web", branch: "main" },
    });
  const gitea = from("gitea");
  assert.match(gitea, /dev\/web/);
  assert.notEqual(gitea, from("github"));
});
