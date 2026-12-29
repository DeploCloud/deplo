import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "../ui/tooltip";
import { DomainConfigFields } from "./domain-config-fields";
import { initialDomainConfig } from "./domain-config";
import { withIntl } from "@/lib/i18n/render-test-helpers";

const behindCloudflare = {
  certProvider: "letsencrypt",
  status: "cloudflare",
} as const;

test("a domain behind Cloudflare opens on the certificate it has", () => {
  assert.equal(
    initialDomainConfig(behindCloudflare).certProvider,
    "letsencrypt",
  );
  assert.equal(
    initialDomainConfig({ ...behindCloudflare, certProvider: undefined })
      .certProvider,
    "letsencrypt",
  );
});

function certTrigger(detected: boolean) {
  const html = renderToStaticMarkup(
    withIntl(
      createElement(
        TooltipProvider,
        null,
        createElement(DomainConfigFields, {
          state: initialDomainConfig(behindCloudflare),
          onChange() {},
          idPrefix: "t",
          proxied: detected,
        }),
      ),
    ),
  );
  return html.match(/<button[^>]*id="t-cert"[^>]*>/)?.[0] ?? "";
}

test("the certificate stays editable while Cloudflare is detected", () => {
  assert.doesNotMatch(certTrigger(true), /\sdisabled=""/);
  assert.doesNotMatch(certTrigger(false), /\sdisabled=""/);
});

function fields(tunnel: boolean) {
  return renderToStaticMarkup(
    withIntl(
      createElement(
        TooltipProvider,
        null,
        createElement(DomainConfigFields, {
          state: initialDomainConfig(behindCloudflare),
          onChange() {},
          idPrefix: "t",
          tunnel,
        }),
      ),
    ),
  );
}

test("a tunnel-served domain is told it needs no certificate of its own", () => {
  const note = /it\s+needs no certificate of its own/;
  assert.match(fields(true), note);
  assert.doesNotMatch(fields(true), /id="t-cert"/);
  assert.doesNotMatch(fields(false), note);
  assert.match(fields(false), /id="t-cert"/);
});
