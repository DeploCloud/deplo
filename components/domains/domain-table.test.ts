import { test } from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { createElement as h } from "react";
import { renderToPipeableStream } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { DomainDnsHints } from "@/lib/data/domains/dns-check";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import type { Domain } from "@/lib/types/domain";
import { DomainNotices } from "./domain-notices";
import { DomainTable } from "./domain-table";

const domain = {
  id: "dom_1",
  appId: "prj_1",
  name: "wrong.example.io",
  status: "misconfigured",
  source: "custom",
  ssl: false,
  serviceName: "web",
  appSlug: "web",
} as unknown as Domain & { serviceName: string; appSlug: string };

test("the domains render before their DNS was read, and the wrong record streams in", async () => {
  let answer!: (hints: DomainDnsHints) => void;
  const hints = new Promise<DomainDnsHints>((resolve) => (answer = resolve));
  let html = "";
  const sink = new Writable({
    write(chunk, _enc, done) {
      html += chunk;
      done();
    },
  });
  const ended = new Promise((resolve) => sink.on("finish", resolve));
  const shared = { serverIp: "203.0.113.10", hints };
  await new Promise<void>((resolve, reject) => {
    const { pipe } = renderToPipeableStream(
      withIntl(
        h(
          AppRouterContext,
          { value: {} as never },
          h(
            PathnameContext,
            { value: "/acme/apps/web/domains" },
            h(
              TooltipProvider,
              null,
              h(DomainNotices, {
                appId: "prj_1",
                domains: [domain],
                ...shared,
              }),
              h(DomainTable, {
                domains: [domain],
                isCompose: false,
                showContainer: false,
                services: [],
                ...shared,
              }),
            ),
          ),
        ),
      ),
      {
        onShellReady: () => {
          pipe(sink);
          resolve();
        },
        onShellError: reject,
      },
    );
  });

  assert.match(html, /wrong\.example\.io/);
  assert.match(html, /203\.0\.113\.10/);
  assert.doesNotMatch(html, /198\.51\.100\.7|2001:db8::1/);

  answer({
    serverIpv6: "2001:db8::1",
    strays: { dom_1: { type: "A", address: "198.51.100.7" } },
  });
  await ended;
  assert.match(html, /198\.51\.100\.7/);
  assert.match(html, /2001:db8::1/);
});
