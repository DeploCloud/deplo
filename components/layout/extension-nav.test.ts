import { test } from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { ExtensionPages } from "@/lib/data/extensions/pages";
import {
  ExtensionPagesProvider,
  useExtensionName,
  useExtensionNav,
} from "./extension-pages";

const ext = (slug: string, name: string, ...paths: string[]) => ({
  installationId: slug,
  slug,
  name,
  iconUrl: null,
  pages: paths.map((path) => ({
    path,
    title: `${name} ${path}`,
    href: `/extensions/${slug}${path === "/" ? "" : path}`,
    iconUrl: null,
  })),
});

function read(pathname: string, pages: ExtensionPages[]) {
  let nav!: ReturnType<typeof useExtensionNav>;
  let name: string | undefined;
  function Probe() {
    nav = useExtensionNav(pathname);
    name = useExtensionName(pathname);
    return null;
  }
  renderToStaticMarkup(
    React.createElement(
      ({ children }: { children?: React.ReactNode }) =>
        ExtensionPagesProvider({ pages, children }),
      null,
      React.createElement(Probe),
    ),
  );
  return {
    entries: nav.entries.map((i) => [i.text, i.href, i.submenu]),
    open: nav.open?.map((i) => i.href) ?? null,
    name,
  };
}

test("each extension puts one entry of its own in the team menu", () => {
  const pages = [
    ext("uptime", "Uptime", "/"),
    ext("shop", "Shop", "/", "/orders"),
  ];
  assert.deepEqual(read("/", pages), {
    entries: [
      ["Uptime /", "/extensions/uptime", false],
      ["Shop", "/extensions/shop", true],
    ],
    open: null,
    name: undefined,
  });
  assert.equal(read("/extensions/uptime", pages).name, "Uptime");
  assert.equal(read("/extensions/uptime", pages).open, null);
  assert.deepEqual(read("/extensions/shop/orders", pages).open, [
    "/extensions/shop",
    "/extensions/shop/orders",
  ]);
  assert.equal(read("/extensions/shopping", pages).open, null);
  assert.deepEqual(read("/", []).entries, []);
});
