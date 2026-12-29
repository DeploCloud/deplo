import { test } from "node:test";
import assert from "node:assert/strict";

test("a date field lays out as a block, so its picker icon sits at the end", async () => {
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { Input } = await import("./input");
  const classes = (type: string) =>
    renderToStaticMarkup(React.createElement(Input, { type }))
      .match(/class="([^"]*)"/)![1]
      .split(" ");
  for (const type of ["datetime-local", "date", "time"]) {
    assert.ok(classes(type).includes("block"), type);
    assert.ok(!classes(type).includes("flex"), type);
  }
  assert.ok(classes("text").includes("flex"));
});
