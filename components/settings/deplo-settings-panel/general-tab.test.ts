import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";

import { TooltipProvider } from "@/components/ui/tooltip";
import { messagesFor } from "@/lib/i18n/catalog";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { RetentionStrip } from "../retention-strip";
import { tunnelProblem, type PanelTunnel } from "./panel-tunnel-card";
import { httpsProblem } from "./use-panel-https";

const cert = (over = {}) => ({
  domain: "panel.acme.com",
  fallbackDomain: null,
  enabled: true,
  certificateTrusted: true,
  unavailable: null,
  ...over,
});

test("the address says something only when its certificate is a problem", () => {
  assert.equal(httpsProblem(null), null);
  assert.equal(httpsProblem(cert()), null);
  assert.equal(httpsProblem(cert({ certificateTrusted: null })), null);
  assert.equal(httpsProblem(cert({ certificateTrusted: false })), "untrusted");
  assert.equal(httpsProblem(cert({ enabled: false })), "unencrypted");
  assert.equal(
    httpsProblem(cert({ enabled: false, unavailable: "offline" })),
    null,
  );
});

test("the tunnel says something only when it is not carrying the panel", () => {
  const t = createTranslator({
    locale: "en",
    messages: messagesFor("en"),
    namespace: "platform.tunnel",
  });
  const said = (over: Partial<PanelTunnel>, failed: string | null = null) =>
    tunnelProblem(
      t,
      {
        enabled: true,
        hostname: "panel.acme.com",
        status: "healthy",
        connections: 4,
        error: null,
        unavailable: null,
        backupUrl: null,
        warning: null,
        ...over,
      },
      failed,
    );
  assert.equal(said({}), null);
  assert.equal(said({ enabled: false, status: null, connections: 0 }), null);
  assert.equal(
    said({ enabled: false, unavailable: "Add this server first." }),
    "Add this server first.",
  );
  assert.match(said({ status: "down", connections: 0 })!, /not connected/);
  assert.equal(tunnelProblem(t, null, "No answer"), "No answer");
});

test("only a Deplo with Origin asks how long the network logs stay", () => {
  const fields = (
    networkLogDays: { connections: number; access: number } | null,
  ) =>
    [
      ...renderToStaticMarkup(
        withIntl(
          createElement(
            TooltipProvider,
            null,
            createElement(RetentionStrip, {
              settings: {
                logMaxDays: 7,
                deploymentsKept: 100,
                activityKeepDays: 365,
              },
              networkLogDays,
            }),
          ),
        ),
      ).matchAll(/<input id="([^"]+)"[^>]* value="(\d+)"/g),
    ].map(([, id, value]) => `${id}=${value}`);
  const kept = ["log-max-days=7", "deployments-kept=100", "activity-kept=365"];
  assert.deepEqual(fields(null), kept);
  assert.deepEqual(fields({ connections: 30, access: 14 }), [
    ...kept,
    "connections-log-days=30",
    "access-log-days=14",
  ]);
});
