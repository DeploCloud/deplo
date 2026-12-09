import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DEPLO } from "../../iso/parts";
import { AGENTS } from "./agents";
import { ConnectGraphic } from "./connect-graphic";
import { withIntl } from "@/lib/i18n/render-test-helpers";

test("the cable is drawn over Deplo's right face, so it reaches the port", () => {
  const agent = AGENTS.find((a) => a.id === "claude-code")!;
  const svg = renderToStaticMarkup(
    withIntl(createElement(ConnectGraphic, { state: "connected", agent })),
  );
  const cube = svg.indexOf(`fill="${DEPLO.right}"`);
  const cable = svg.indexOf(`data-iso="draw"`);
  assert.ok(cube > 0 && cable > 0, "both are drawn");
  assert.ok(cable > cube, "the cable comes after the cube");
});
