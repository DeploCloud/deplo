import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import { CarouselControls } from "./carousel";

const controls = (active: number, snaps?: number) => {
  const html = renderToStaticMarkup(
    withIntl(
      createElement(CarouselControls, {
        labels: ["one", "two", "three", "four"],
        active,
        snaps,
        go: () => {},
      }),
    ),
  );
  const button = (label: string) =>
    html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0];
  const off = (label: string) => / disabled=""/.test(button(label) ?? "");
  return { html, button, off };
};

test("before the row is measured, every slide has a dot", () => {
  const { html, off } = controls(0);
  assert.equal(html.match(/aria-current=/g)?.length, 4);
  assert.ok(off("Scroll left"));
  assert.ok(!off("Scroll right"));
});

test("slides that never reach the start share the last dot", () => {
  const { html, button, off } = controls(2, 3);
  assert.equal(html.match(/aria-current=/g)?.length, 3);
  assert.equal(button("four"), undefined);
  assert.match(button("three") ?? "", /aria-current="true"/);
  assert.ok(off("Scroll right"));
  assert.ok(!off("Scroll left"));
});
