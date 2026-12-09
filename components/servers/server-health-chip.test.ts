import { test } from "node:test";
import assert from "node:assert/strict";
import { createFormatter, createTranslator } from "next-intl";

import { healthTip } from "@/app/(dashboard)/[team]/settings/servers/server-health-chip";
import { messagesFor } from "@/lib/i18n/catalog";
import { formats } from "@/lib/i18n/format";
import { HEALTH_MESSAGES } from "@/lib/infra/server-health";
import {
  AGENT_REINSTALL_MESSAGE,
  cantReachDeploMessage,
} from "@/lib/agent-reachability";

const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "servers.health",
});
const f = formats(createFormatter({ locale: "en", onError: () => {} }), "en");

test("an offline server that links in is told to check the machine, and nothing about ports", () => {
  const tip = healthTip(t, f, {
    status: "offline",
    message: HEALTH_MESSAGES.offline,
    checkedAt: new Date().toISOString(),
    traefikEnabled: true,
    lastReachedAt: null,
  });
  assert.ok(tip.startsWith(HEALTH_MESSAGES.offline), tip);
  assert.doesNotMatch(tip, /9443|port|firewall/i);
});

// The page passes what the recorder decides (offlineAdvice): never "is the machine on" for a server that never connected.
test("an offline server only a reinstall or a connection brings back is told so", () => {
  for (const advice of [
    AGENT_REINSTALL_MESSAGE,
    cantReachDeploMessage("panel.example.com"),
  ]) {
    const tip = healthTip(
      t,
      f,
      {
        status: "offline",
        message: "The agent did not answer (connection refused).",
        checkedAt: new Date().toISOString(),
        traefikEnabled: true,
        lastReachedAt: null,
      },
      advice,
    );
    assert.equal(tip.split(" · ")[0], advice);
    assert.doesNotMatch(tip, /machine is on/);
  }
});

test("an offline server's tip is only what to check, whatever an older check stored", () => {
  for (const message of [
    "The agent did not answer (connection refused). Is it running on the host?",
    "The agent did not answer within the health-check deadline.",
    null,
  ]) {
    const tip = healthTip(t, f, {
      status: "offline",
      message,
      checkedAt: new Date().toISOString(),
      traefikEnabled: true,
      lastReachedAt: null,
    });
    assert.equal(tip.split(" · ")[0], HEALTH_MESSAGES.offline, tip);
    assert.doesNotMatch(tip, /did not answer|refused|9443|firewall/i);
  }
});
