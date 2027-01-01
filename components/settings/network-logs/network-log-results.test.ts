import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type {
  NetworkLogMatch,
  NetworkLogResult,
} from "@/lib/data/network-logs/search";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import { NetworkLogResults, useResultNotes } from "./network-log-results";

const EMPTY: NetworkLogResult = {
  matches: [],
  searched: 1,
  unreachable: [],
  incomplete: [],
  lost: [],
  trimmed: [],
  unseen: [],
  addedLater: [],
  unread: [],
  truncated: false,
};
const IP = "203.0.113.7";
const AT = "2026-12-20T10:00:00.000Z";
const MATCH: NetworkLogMatch = {
  teamId: "team_1",
  teamName: "Acme",
  teamSlug: "acme-2",
  nowTeamId: null,
  nowTeamName: null,
  appId: "p",
  name: "web",
  ownerToday: false,
  address: "own",
  since: "2026-12-01T00:00:00.000Z",
  until: null,
  rows: [
    {
      at: AT,
      serverName: "eu-1",
      protocol: "tcp",
      sourceIp: "2001:db8::2",
      sourcePort: 40000,
      egressIp: IP,
      destinationIp: "198.51.100.9",
      destinationPort: 25,
      container: "web-1",
      network: "deplo-web_default",
    },
  ],
};

function Page({
  result,
  kind,
}: {
  result: NetworkLogResult;
  kind: "connections" | "visits";
}) {
  const notes = useResultNotes(result, IP);
  return createElement(NetworkLogResults, {
    kind,
    asked: {
      ip: IP,
      what: `${IP} · 25`,
      from: "2026-12-20T09:55:00.000Z",
      to: "2026-12-20T10:05:00.000Z",
      zone: "Europe/Rome (GMT+1)",
    },
    result,
    notes,
  });
}
const page = (
  over: Partial<NetworkLogResult>,
  kind: "connections" | "visits" = "connections",
) =>
  renderToStaticMarkup(
    withIntl(createElement(Page, { kind, result: { ...EMPTY, ...over } })),
  );

test("the page says what the results leave out", () => {
  const html = page({
    truncated: true,
    unreachable: [
      { serverId: "a", serverName: "eu-1", reason: "offline" },
      { serverId: "b", serverName: "eu-2", reason: "outdated" },
      { serverId: "c", serverName: "srv_c", reason: "removed" },
      { serverId: "e", serverName: "eu-5", reason: "stopped" },
    ],
    incomplete: [{ serverId: "d", serverName: "eu-4" }],
    lost: [{ serverId: "f", serverName: "eu-6" }],
    trimmed: [{ serverId: "g", serverName: "eu-7" }],
    unseen: [{ serverId: "h", serverName: "eu-8" }],
    addedLater: [{ serverId: "i", serverName: "eu-9" }],
  });
  for (const said of [
    "Not everything is here",
    "Did not answer: eu-1",
    "No log to read on eu-2",
    "anymore: srv_c",
    "Stopped answering midway: eu-5. Only some of their rows are here",
    "On eu-4, this log does not cover all of that time",
    "On eu-6, some rows of the days searched could not be kept",
    "On eu-7, the log reached 10 GB",
    "This address is not on eu-8 itself",
    "203.0.113.7 was marked on eu-9 after that time",
  ])
    assert.ok(html.includes(said), said);
});

test("no server asked is not the same as nothing found", () => {
  assert.match(page({}), /Nothing found/);
  assert.match(
    page({ searched: 0 }),
    /None of your servers has 203\.0\.113\.7, so nothing was searched/,
  );
  const unsure = page({
    searched: 0,
    unreachable: [{ serverId: "a", serverName: "eu-1", reason: "offline" }],
  });
  assert.match(
    unsure,
    /None of the servers that answered has 203\.0\.113\.7, so nothing was searched/,
  );
  assert.match(unsure, /Did not answer: eu-1/);
  assert.doesNotMatch(unsure, /Nothing found/);
});

test("nothing is said to be empty when no log was read whole", () => {
  const off = {
    unreachable: [
      { serverId: "a", serverName: "eu-1", reason: "offline" as const },
    ],
  };
  assert.doesNotMatch(page(off), /Nothing found/);
  assert.doesNotMatch(page({ truncated: true }), /Nothing found/);
  const unread = page({ unread: [{ serverId: "a", serverName: "eu-1" }] });
  assert.match(unread, /Time ran out before eu-1 could be read/);
  assert.doesNotMatch(unread, /Nothing found|Not everything is here/);
  const matches = [{ ...MATCH, rows: [] }];
  assert.match(page({ matches }), /Nothing in the log/);
  assert.doesNotMatch(page({ ...off, matches }), /Nothing in the log/);
});

test("the results say what was searched, when, in which zone, and what the log cannot tell", () => {
  const html = page({});
  assert.match(html, /Results for 203\.0\.113\.7 · 25, from 12\/20\/2026/);
  assert.match(html, /Europe\/Rome \(GMT\+1\)/);
  assert.match(html, /records a connection when it opens/);
  assert.match(page({}, "visits"), /does not say which of the server/);
});

test("a match names the team, its own address in Deplo, the App and since when", () => {
  const html = page({ matches: [MATCH] });
  for (const said of [
    /Acme/,
    /acme-2/,
    /web/,
    /Had this address since 12\/1\/2026/,
    /\[2001:db8::2\]:40000/,
    /198\.51\.100\.9:25 tcp/,
  ])
    assert.match(html, said);
  assert.match(html, /web-1 · deplo-web_default/);
  const visit = { at: AT, serverName: "eu-1", router: "deplo-web@docker" };
  assert.match(
    page({ matches: [{ ...MATCH, rows: [visit] }] }, "visits"),
    /deplo-web@docker/,
  );
  const until = "2026-12-20T09:55:00.000Z";
  assert.match(
    page({ matches: [{ ...MATCH, until }] }),
    /Had this address from 12\/1\/2026.* to 12\/20\/2026/,
  );
});

test("an owner that is not proven, or changed since, is never just named", () => {
  const said = (over: Partial<NetworkLogMatch>) =>
    page({ matches: [{ ...MATCH, ...over }] });
  assert.match(
    said({ nowTeamId: "team_2", nowTeamName: "Beta" }),
    /Now it belongs to Beta/,
  );
  assert.match(
    said({ ownerToday: true, address: "other" }),
    /this is today&#x27;s owner/,
  );
  assert.match(said({}), /The log says so/);
  assert.match(said({ nowTeamId: "team_2" }), /The log says so/);
  for (const guess of [
    { ownerToday: true },
    { teamId: null, teamName: null },
    { rows: [] },
  ])
    assert.doesNotMatch(said(guess), /The log says so/);
  assert.match(
    said({ ownerToday: true, address: "own" }),
    /does not name the owner: this team only had the address then/,
  );
  const both = said({
    ownerToday: true,
    address: null,
    nowTeamId: "team_2",
    nowTeamName: "Beta",
  });
  assert.match(both, /The domain belongs to Beta: these visits may be theirs/);
  assert.doesNotMatch(both, /Now it belongs|today&#x27;s owner/);
  assert.match(said({ address: "shared", since: null }), /shared address/);
  assert.match(said({ address: "other", since: null }), /given to another/);
  const none = said({ address: "none", since: null });
  assert.match(none, /No team is on record as having this address then/);
  assert.doesNotMatch(none, /shared address/);
  assert.doesNotMatch(said({ address: null, since: null }), /shared address/);
  assert.match(said({ teamName: null, teamSlug: null }), /team_1/);
  const nobody = said({
    teamId: null,
    teamName: null,
    teamSlug: null,
    appId: null,
    name: null,
    address: "shared",
    since: null,
  });
  assert.match(nobody, /Unknown team/);
  assert.match(nobody, /The App was not recognized/);
  assert.doesNotMatch(nobody, /The log says so/);
  const lost = said({ name: null, appId: null });
  assert.match(lost, /The App was not recognized/);
  assert.match(lost, /web-1 · deplo-web_default/);
});
