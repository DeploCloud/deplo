import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { sharedPoll } from "./shared-poll";

const { Share, useShared } = sharedPoll<string>(async (id) => id, 5_000);

function Reader({ id, enabled }: { id: string; enabled?: boolean }) {
  const { value, failed } = useShared(id, { enabled });
  return `${value ?? "none"}:${failed}`;
}

const render = (...readers: { id: string; enabled?: boolean }[]) =>
  renderToStaticMarkup(
    createElement(
      Share,
      { id: "db_1", seed: "seeded" },
      readers.map((r, i) => createElement(Reader, { key: i, ...r })),
    ),
  );

test("every reader of the shared id sees the one share's answer", () => {
  assert.equal(
    render({ id: "db_1" }, { id: "db_1" }),
    "seeded:falseseeded:false",
  );
});

test("a reader of another id is not handed the share's answer", () => {
  assert.equal(render({ id: "db_2" }), "none:false");
});

test("a disabled reader reads nothing", () => {
  assert.equal(render({ id: "db_1", enabled: false }), "none:false");
});
