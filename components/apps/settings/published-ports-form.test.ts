import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { PublishedPortsForm } from "./published-ports-form";

const html = (props: Partial<Parameters<typeof PublishedPortsForm>[0]> = {}) =>
  renderServerView(
    createElement(PublishedPortsForm, {
      appId: "prj_1",
      ports: [],
      canExposePorts: false,
      ...props,
    }),
  );

test("on a shared address the form says why and links to the bigger plan", () => {
  const out = html({
    needsDedicatedIp: { upgradeUrl: "https://billing.example.com/up" },
  });
  assert.match(out, /Publishing ports needs a dedicated IP/);
  assert.match(out, /href="https:\/\/billing\.example\.com\/up"/);
  assert.match(out, />Upgrade plan</);
});

test("without an upgrade link it still says why, and a plain refusal stays as before", () => {
  const noLink = html({ needsDedicatedIp: { upgradeUrl: null } });
  assert.match(noLink, /Publishing ports needs a dedicated IP/);
  assert.doesNotMatch(noLink, /Upgrade plan/);

  const plain = html();
  assert.doesNotMatch(
    plain,
    /Publishing ports needs a dedicated IP|Upgrade plan/,
  );
  assert.doesNotMatch(
    html({
      canExposePorts: true,
      needsDedicatedIp: { upgradeUrl: "https://billing.example.com/up" },
    }),
    /Publishing ports needs a dedicated IP|Upgrade plan/,
  );
});
