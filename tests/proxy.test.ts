import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

import { PATH_HEADER } from "@/lib/team-path";
import { config, proxy } from "../proxy";

const PANEL = "https://deplo.example.com";
const previous = process.env.DEPLO_PUBLIC_URL;

afterEach(() => {
  if (previous === undefined) delete process.env.DEPLO_PUBLIC_URL;
  else process.env.DEPLO_PUBLIC_URL = previous;
});

function headersFor(url: string, headers: Record<string, string> = {}) {
  process.env.DEPLO_PUBLIC_URL = PANEL;
  const res = proxy(new NextRequest(new Request(url, { headers })));
  return {
    csp: res.headers.get("content-security-policy") ?? "",
    hsts: res.headers.get("strict-transport-security"),
  };
}

test("the panel's own address, behind a proxy that terminates TLS, is treated as https", () => {
  const { csp, hsts } = headersFor("http://deplo.example.com/login", {
    host: "deplo.example.com",
    "x-forwarded-proto": "https",
  });
  assert.match(csp, /upgrade-insecure-requests/);
  assert.ok(hsts, "an https panel still gets HSTS");
});

test("a request that arrived on plain http gets NEITHER upgrade nor HSTS", () => {
  const { csp, hsts } = headersFor("http://198.51.100.7:3000/login", {
    host: "198.51.100.7:3000",
  });
  assert.doesNotMatch(
    csp,
    /upgrade-insecure-requests/,
    "upgrading here breaks every stylesheet on the page",
  );
  assert.equal(hsts, null, "HSTS has no business on a plain-http response");
});

test("x-forwarded-proto: http is believed over the configured address", () => {
  const { csp, hsts } = headersFor("http://deplo.example.com/login", {
    host: "deplo.example.com",
    "x-forwarded-proto": "http",
  });
  assert.doesNotMatch(csp, /upgrade-insecure-requests/);
  assert.equal(hsts, null);
});

test("with no proxy header at all, only the configured host counts as https", () => {
  const canonical = headersFor("http://deplo.example.com/login", {
    host: "deplo.example.com",
  });
  assert.match(
    canonical.csp,
    /upgrade-insecure-requests/,
    "an https instance behind a proxy that sets no header keeps its hardening",
  );

  const other = headersFor("http://198.51.100.7:3000/login", {
    host: "198.51.100.7:3000",
  });
  assert.doesNotMatch(other.csp, /upgrade-insecure-requests/);
});

test("a page served over http may still ask the panel's own https address", () => {
  const { csp } = headersFor("http://deplo.example.com/login", {
    host: "deplo.example.com",
    "x-forwarded-proto": "http",
  });
  assert.match(csp, /connect-src 'self' https:\/\/deplo\.example\.com(;|$)/);
});

test("the generated host gets no HSTS, so its certificate warning stays skippable", () => {
  const { csp, hsts } = headersFor("https://deplo-cb007109.deplo.site/login", {
    host: "deplo-cb007109.deplo.site",
    "x-forwarded-proto": "https",
  });
  assert.equal(hsts, null);
  assert.match(csp, /upgrade-insecure-requests/, "still an https page");
});

test("HSTS is remembered for months, so it never carries preload or subdomains", () => {
  const { hsts } = headersFor("http://deplo.example.com/login", {
    host: "deplo.example.com",
    "x-forwarded-proto": "https",
  });
  assert.doesNotMatch(hsts ?? "", /preload/);
  assert.doesNotMatch(hsts ?? "", /includeSubDomains/);
});

test("a signed-out visit keeps the page it was going to", () => {
  process.env.DEPLO_PUBLIC_URL = PANEL;
  const loginFor = (url: string) =>
    new URL(
      proxy(new NextRequest(new Request(`${PANEL}${url}`))).headers.get(
        "location",
      ) ?? "",
    );
  for (const page of [
    "/new?compose=https%3A%2F%2Fgithub.com%2Facme%2Fapp",
    "/acme/apps/web?tab=logs&q=a%26b",
    "/apps/web",
  ])
    assert.equal(loginFor(page).searchParams.get("next"), page);
  assert.equal(loginFor("/").search, "");
  assert.equal(loginFor("/welcome").search, "");
});

test("a page learns its own path from the proxy, never from the browser", () => {
  process.env.DEPLO_PUBLIC_URL = PANEL;
  const res = proxy(
    new NextRequest(
      new Request(`${PANEL}/acme/apps?tab=a`, {
        headers: { cookie: "deplo.session_token=x", [PATH_HEADER]: "/forged" },
      }),
    ),
  );
  assert.equal(
    res.headers.get(`x-middleware-request-${PATH_HEADER}`),
    "/acme/apps?tab=a",
  );
});

test("a Deplo move's progress page opens without a session", () => {
  process.env.DEPLO_PUBLIC_URL = PANEL;
  const res = proxy(new NextRequest(new Request(`${PANEL}/moving/dmv_abc`)));
  assert.equal(res.headers.get("location"), null);
});

test("an activation link opens without a session", () => {
  process.env.DEPLO_PUBLIC_URL = PANEL;
  const res = proxy(new NextRequest(new Request(`${PANEL}/activate/tok_1`)));
  assert.equal(res.headers.get("location"), null);
});

test("the installed app's files skip the sign-in redirect, and nothing else does", () => {
  const guarded = new RegExp(`^${config.matcher[0].source}$`);
  for (const file of [
    "/manifest.webmanifest",
    "/sw.js",
    "/offline.html",
    "/icon-192.png",
    "/icon-512.png",
    "/apple-icon.png",
  ])
    assert.ok(!guarded.test(file), `${file} must load without a session`);
  for (const page of [
    "/acme",
    "/acme/apps/web",
    "/sw.jsx",
    "/icon-192.png.html",
    "/login",
  ])
    assert.ok(guarded.test(page), `${page} must still pass through the proxy`);
});

test("a team whose name starts like a flat route is still a team page", () => {
  const guarded = new RegExp(`^${config.matcher[0].source}$`);
  for (const page of ["/apicella", "/api-team/apps/web", "/installers/logs"])
    assert.ok(guarded.test(page), `${page} must reach the proxy`);
  for (const flat of [
    "/api/graphql",
    "/install",
    "/install.sh",
    "/install-agent",
    "/install-agent.sh",
    "/install-agent/deplo-agent",
    "/uninstall.sh",
    "/uninstall-agent.sh",
  ])
    assert.ok(!guarded.test(flat), `${flat} answers without a session`);
});
