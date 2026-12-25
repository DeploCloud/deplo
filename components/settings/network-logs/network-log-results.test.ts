import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { NetworkLogResult } from "@/lib/data/network-logs/search";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { NetworkLogResults, useResultNotes } from "./network-log-results";

const EMPTY: NetworkLogResult = {
  matches: [],
  searched: 1,
  unreachable: [],
  incomplete: [],
  truncated: false,
};

function Page({ result }: { result: NetworkLogResult }) {
  const notes = useResultNotes(result);
  return createElement(NetworkLogResults, {
    kind: "connections",
    ip: "203.0.113.7",
    result,
    notes,
  });
}
const page = (over: Partial<NetworkLogResult>) =>
  renderToStaticMarkup(
    withIntl(createElement(Page, { result: { ...EMPTY, ...over } })),
  );

test("the page says what the results leave out", () => {
  const html = page({
    truncated: true,
    unreachable: [
      { serverId: "a", serverName: "eu-1", reason: "offline" },
      { serverId: "b", serverName: "eu-2", reason: "outdated" },
      { serverId: "c", serverName: "srv_c", reason: "removed" },
    ],
    incomplete: [{ serverId: "d", serverName: "eu-4" }],
  });
  for (const said of [
    "Not everything is here",
    "Did not answer: eu-1",
    "No log to read on eu-2",
    "anymore: srv_c",
    "On eu-4, these logs do not go back that far",
  ])
    assert.ok(html.includes(said), said);
});

test("no server asked is not the same as nothing found", () => {
  assert.match(page({}), /Nothing found/);
  assert.match(page({ searched: 0 }), /No server had 203\.0\.113\.7/);
});

test("a match names the team, the App and since when", () => {
  const match = {
    teamId: "t",
    teamName: "Acme",
    appId: "p",
    name: "web",
    since: "2026-12-01T00:00:00.000Z",
    rows: [
      {
        at: "2026-12-20T10:00:00.000Z",
        serverName: "eu-1",
        protocol: "tcp",
        sourceIp: "2001:db8::2",
        sourcePort: 40000,
        egressIp: "203.0.113.7",
        destinationIp: "198.51.100.9",
        destinationPort: 25,
      },
    ],
  };
  const html = page({ matches: [match] });
  assert.match(html, /Acme/);
  assert.match(html, /web/);
  assert.match(html, /Had this address since 12\/1\/2026/);
  assert.match(html, /\[2001:db8::2\]:40000/);
  assert.match(html, /198\.51\.100\.9:25 tcp/);
  assert.match(
    page({ matches: [{ ...match, since: null, rows: [] }] }),
    /Through a shared address/,
  );
});
