import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { withIntl } from "@/lib/i18n/render-test-helpers";

import {
  WindowSelector,
  WINDOWS,
} from "@/components/monitoring/dashboard-parts";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  SegmentedTabsList,
  SegmentedTabsTrigger,
  focusQuietly,
} from "./tabs";

const label = (ms: number) =>
  ms === 60_000 ? "Last minute" : `Last ${ms / 60_000} min`;

test("every chart window remains selectable with exactly one pressed option", () => {
  for (const selected of WINDOWS) {
    const html = renderToStaticMarkup(
      withIntl(
        createElement(WindowSelector, {
          windowMs: selected.ms,
          onChange() {},
        }),
      ),
    );
    const weights = [...html.matchAll(/<button[^>]*class="([^"]*)"/g)].map(
      ([, classes]) =>
        classes.match(/\bfont-(?:normal|medium|semibold|bold)\b/g)?.join(" ") ??
        "inherited",
    );
    assert.equal(
      new Set(weights).size,
      1,
      "Selected and inactive options keep the same weight",
    );
    assert.equal((html.match(/aria-pressed="true"/g) ?? []).length, 1);
    assert.match(
      html,
      new RegExp(`aria-pressed="true"[^>]*>${label(selected.ms)}<`),
    );
    for (const window of WINDOWS) assert.ok(html.includes(label(window.ms)));
  }
});

for (const segmented of [false, true]) {
  test(`${segmented ? "segmented" : "standard"} tabs preserve selection and disabled options`, () => {
    const List = segmented ? SegmentedTabsList : TabsList;
    const Trigger = segmented ? SegmentedTabsTrigger : TabsTrigger;
    const html = renderToStaticMarkup(
      createElement(
        Tabs,
        { defaultValue: "one" },
        createElement(
          List,
          null,
          createElement(Trigger, { value: "one" }, "First"),
          createElement(Trigger, { value: "two", disabled: true }, "Second"),
        ),
      ),
    );
    assert.match(html, /data-state="active"[^>]*>First</);
    assert.match(html, /<button[^>]*disabled=""[^>]*>Second</);
    assert.equal((html.match(/role="tab"/g) ?? []).length, 2);
  });
}

test("a tab clicked with the mouse takes the focus without a ring", () => {
  const click = (button: number, ctrlKey = false) => {
    const focused: unknown[] = [];
    focusQuietly({
      button,
      ctrlKey,
      currentTarget: { focus: (o: unknown) => focused.push(o) },
    } as unknown as Parameters<typeof focusQuietly>[0]);
    return focused;
  };
  assert.deepEqual(click(0), [{ focusVisible: false, preventScroll: true }]);
  assert.deepEqual(click(2), [], "the right button opens the browser's menu");
  assert.deepEqual(click(0, true), []);
});
