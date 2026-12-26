import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import {
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import type {
  InstalledExtension,
  StagedPackage,
} from "@/lib/data/extension-packages";
import { ExtensionsTab } from "./extensions-tab";

const realFetch = globalThis.fetch;
const sent: string[] = [];
let refreshes = 0;
let refuse = false;

beforeEach(() => {
  sent.length = 0;
  refreshes = 0;
  refuse = false;
  globalThis.fetch = async (_url, init) => {
    const { query } = JSON.parse(String(init?.body)) as { query: string };
    sent.push(query.split(/[\s({]/)[0]);
    if (query.startsWith("mutation") && refuse)
      return Response.json({ errors: [{ message: "no" }] });
    return Response.json({
      data: { extensions: [], removedExtensionData: [] },
    });
  };
});

after(() => {
  globalThis.fetch = realFetch;
});

/** What the tab draws, as elements: their handlers can be called with no browser. */
function drawn(): ReactElement<Record<string, unknown>>[] {
  let tree: ReactNode;
  function Probe() {
    tree = ExtensionsTab({ maxBytes: 1 });
    return null;
  }
  const router = { refresh: () => refreshes++ } as unknown as AppRouterInstance;
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(
        PathnameContext.Provider,
        { value: "/acme/settings/platform" },
        withIntl(createElement(Probe)),
      ),
    ),
  );
  const out: ReactElement<Record<string, unknown>>[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement<Record<string, unknown>>(n)) return;
    out.push(n);
    walk(n.props.children as ReactNode);
  };
  walk(tree);
  return out;
}

const handler = <T>(name: string): T => {
  const found = drawn().find((e) => typeof e.props[name] === "function");
  assert.ok(found, name);
  return found.props[name] as T;
};

type Act = (x: unknown, settings?: unknown[]) => Promise<{ ok: boolean }>;
const staged = {
  stagedId: "stg_1",
  slug: "uptime",
  update: { fromVersion: "1.0.0" },
} as StagedPackage;

test("installing or updating draws the menu again: its pages may be new", async () => {
  for (const name of ["onInstall", "onUpdate"]) {
    refreshes = 0;
    assert.equal((await handler<Act>(name)(staged, [])).ok, true);
    assert.equal(refreshes, 1, name);
  }
});

test("a refused install leaves the menu alone", async () => {
  refuse = true;
  assert.equal((await handler<Act>("onInstall")(staged, [])).ok, false);
  assert.equal(refreshes, 0);
});
