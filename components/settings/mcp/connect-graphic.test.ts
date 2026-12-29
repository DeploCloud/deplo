import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { LIVE } from "@/components/art/flat";
import { MARK_PATH } from "@/components/logo";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { AGENTS } from "./agents";
import { ConnectGraphic, type ConnectState } from "./connect-graphic";

const agent = AGENTS.find((a) => a.id === "chatgpt")!;
const drawn = (state: ConnectState) =>
  renderToStaticMarkup(
    withIntl(createElement(ConnectGraphic, { state, agent })),
  );

test("the wire turns live only once the agent is connected", () => {
  assert.ok(!drawn("picked").includes(LIVE));
  assert.ok(!drawn("reaching").includes(LIVE));
  assert.ok(drawn("connected").includes(`stroke="${LIVE}"`));
});

test("the wire runs only while the agent is being reached", () => {
  assert.ok(!drawn("picked").includes('data-move="march"'));
  assert.ok(drawn("reaching").includes('data-move="march"'));
});

test("every state shows the instance beside the agents", () => {
  for (const state of ["idle", "picked", "reaching", "connected"] as const)
    assert.ok(drawn(state).includes(MARK_PATH), state);
});
