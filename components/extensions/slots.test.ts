import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { BadgeTone, ExtensionSlot } from "@/lib/data/extensions/slots";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { appPagesAt, pageHref, targetOf } from "./page-href";
import { SlotChips } from "./slot-chips";
import { type Slots, SlotsProvider } from "./slot-context";
import { SlotButtons, SlotPanel } from "./slot-panel";

const slot = (
  title: string,
  tone: BadgeTone = "neutral",
  over: Partial<ExtensionSlot> = {},
): ExtensionSlot => ({
  installationId: `ext_${title}`,
  slug: title.toLowerCase(),
  name: title,
  iconUrl: null,
  title,
  page: null,
  badge: { label: `${title} word`, tone },
  rows: [],
  points: [],
  actions: [],
  frame: null,
  ...over,
});

const draw = (slots: Slots, node: ReactNode) =>
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: {} as AppRouterInstance },
      createElement(
        PathnameContext.Provider,
        { value: "/acme/apps/web" },
        withIntl(
          createElement(
            TooltipProvider,
            null,
            createElement(
              SlotsProvider,
              { slots } as Parameters<typeof SlotsProvider>[0],
              node,
            ),
          ),
        ),
      ),
    ),
  );

test("the most pressing badge comes first and the ones with no room are counted", () => {
  const html = draw(
    { "app.badge": { a: [slot("One"), slot("Two", "error"), slot("Six")] } },
    createElement(SlotChips, { slot: "app.badge", id: "a", max: 2 }),
  );
  assert.ok(html.indexOf("Two word") < html.indexOf("One word"));
  assert.doesNotMatch(html, /Six word/);
  // One is shown on a phone, two on a desktop.
  assert.match(html, /md:hidden[^>]*>\+2</);
  assert.match(html, /max-md:hidden[^>]*>\+1</);
  assert.equal(
    draw({}, createElement(SlotChips, { slot: "app.badge", id: "a" })),
    "",
  );
});

test("a panel keeps three rows open and the others one click away", () => {
  const html = draw(
    {
      "database.details": {
        d: ["A", "B", "C", "D", "E"].map((n) =>
          slot(n, "neutral", {
            rows: [{ label: "Size", value: "12 MB", tone: "neutral" }],
          }),
        ),
      },
    },
    createElement(SlotPanel, { slot: "database.details", id: "d", on: {} }),
  );
  assert.match(html, /Show 2 more/);
  assert.equal(html.match(/12 MB/g)?.length, 5);
});

test("one extension has its own button in a toolbar, several share a menu", () => {
  const buttons = (names: string[]) =>
    draw(
      {
        "app.logs": {
          a: names.map((n) =>
            slot(n, "neutral", {
              actions: [{ label: `Send ${n}`, fn: "x", sensitive: false }],
            }),
          ),
        },
      },
      createElement(SlotButtons, { slot: "app.logs", id: "a", on: {} }),
    );
  assert.match(buttons(["A"]), /Send A/);
  assert.match(buttons(["A", "B"]), /Extensions/);
  assert.doesNotMatch(buttons(["A", "B"]), /Send A/);
});

test("an address carries what the slot was on, and gives it back", () => {
  const page = {
    path: "/",
    title: "Up",
    href: "/extensions/up",
    iconUrl: null,
  };
  const on = { appId: "prj_1", deploymentId: "dpl_1" };
  assert.equal(
    pageHref(page, { ...on, name: "web" } as typeof on),
    "/extensions/up?app=prj_1&deployment=dpl_1",
  );
  assert.deepEqual(targetOf({ app: "prj_1", deployment: "dpl_1", q: "x" }), on);
  assert.equal(pageHref(page), "/extensions/up");
  assert.equal(
    appPagesAt("web", "settings", "up")({ path: "/more" }),
    "/apps/web/settings/extensions/up/more",
  );
});
