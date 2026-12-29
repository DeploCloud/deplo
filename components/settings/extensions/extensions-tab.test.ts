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
import type { StagedPackage } from "@/lib/data/extensions/packages";
import { __resetServerConnectionForTests } from "@/lib/server-connection";
import { ExtensionsTab } from "./extensions-tab";

const realFetch = globalThis.fetch;
const sent: string[] = [];
let refreshes = 0;
let refuse = false;
let canUpload = true;

beforeEach(async () => {
  await __resetServerConnectionForTests();
  sent.length = 0;
  refreshes = 0;
  refuse = false;
  canUpload = true;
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
    tree = ExtensionsTab({ maxBytes: 1_000, canUpload });
    return null;
  }
  const router = { refresh: () => refreshes++ } as unknown as AppRouterInstance;
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(
        PathnameContext.Provider,
        { value: "/acme/settings/extensions" },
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

test("a file dropped on an open dialog does not take its package's place", () => {
  let uploads = 0;
  class FakeXhr {
    upload = {};
    open() {}
    send() {
      uploads++;
    }
  }
  const had = globalThis.XMLHttpRequest;
  globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
  // A dialog is a portal: what happens in it reaches the page's handlers, from outside its element.
  const drop = (inside: boolean) =>
    handler<(e: unknown) => void>("onDrop")({
      preventDefault() {},
      currentTarget: { contains: () => inside },
      target: {},
      dataTransfer: { types: ["Files"], files: [new File(["x"], "a.depx")] },
    });
  try {
    drop(true);
    assert.equal(uploads, 1);
    drop(false);
    assert.equal(uploads, 1);
    canUpload = false;
    drop(true);
    assert.equal(uploads, 1, "without uploads a drop does nothing");
  } finally {
    globalThis.XMLHttpRequest = had;
  }
});
