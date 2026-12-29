import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { ComposePortsNeedAddress } from "./deploy-source-card";

test("a stack whose ports are not published says why, as Published ports does", () => {
  const out = renderServerView(
    createElement(ComposePortsNeedAddress, {
      needsDedicatedIp: { upgradeUrl: "https://billing.example.com/up" },
    }),
  );
  assert.match(out, /Ports need an address of your own/);
  assert.match(out, /href="https:\/\/billing\.example\.com\/up"/);
  assert.match(out, />Upgrade plan</);
  const noLink = renderServerView(
    createElement(ComposePortsNeedAddress, {
      needsDedicatedIp: { upgradeUrl: null },
    }),
  );
  assert.match(noLink, /Ports need an address of your own/);
  assert.doesNotMatch(noLink, /Upgrade plan/);
});
