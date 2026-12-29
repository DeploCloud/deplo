import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { ExposureSwitch } from "./database-exposure";

const html = (props: Partial<Parameters<typeof ExposureSwitch>[0]> = {}) =>
  renderServerView(
    createElement(ExposureSwitch, {
      checked: false,
      onCheckedChange: () => {},
      canExposePorts: false,
      canConfigure: true,
      ...props,
    }),
  );

test("hosting: a database on a shared address links to the bigger plan", () => {
  const out = html({
    needsDedicatedIp: { upgradeUrl: "https://billing.example.com/up" },
  });
  assert.match(out, /href="https:\/\/billing\.example\.com\/up"/);
  assert.match(out, />Upgrade plan</);
});

test("no hint, or allowed: the switch is as before", () => {
  assert.doesNotMatch(html(), /Upgrade plan/);
  assert.doesNotMatch(
    html({
      canExposePorts: true,
      needsDedicatedIp: { upgradeUrl: "https://billing.example.com/up" },
    }),
    /Upgrade plan/,
  );
  assert.doesNotMatch(
    html({
      canConfigure: false,
      needsDedicatedIp: { upgradeUrl: "https://billing.example.com/up" },
    }),
    /Upgrade plan/,
  );
});
