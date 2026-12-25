import { test } from "node:test";
import assert from "node:assert/strict";

import type { NetworkLogMatch } from "@/lib/data/network-logs/search";
import { networkLogsCsv } from "./csv";

const AT = "2026-12-20T10:00:00.000Z";
const match: NetworkLogMatch = {
  teamId: "team_1",
  teamName: "Società",
  teamSlug: "acme",
  nowTeamId: null,
  nowTeamName: null,
  appId: "prj_1",
  name: "web",
  ownerToday: false,
  address: "shared",
  since: null,
  until: null,
  rows: [{ at: AT, serverName: "eu-1", path: "/", bytes: 5 }],
};
const WHO = '"Società","acme","team_1","web","prj_1","","","","shared","",""';
const HEAD =
  '"team","team_slug","team_id","service","app_id","owner_today_only","team_now","team_now_id","address","since","until"';

test("one line per row, with who it belongs to by name and id", () => {
  assert.equal(
    networkLogsCsv(["at", "path", "bytes"], [match], [], "guard"),
    `\ufeff${HEAD},"at","path","bytes"\n${WHO},"${AT}","/","5"`,
  );
});

test("the period, and an owner that is only today's or changed since, are said", () => {
  const csv = networkLogsCsv(
    ["at"],
    [
      {
        ...match,
        ownerToday: true,
        nowTeamName: "Beta",
        nowTeamId: "team_2",
        address: "own",
        since: "2026-12-01",
        until: "2026-12-20",
      },
    ],
    [],
    "guard",
  );
  assert.match(
    csv,
    /"prj_1","yes","Beta","team_2","own","2026-12-01","2026-12-20"/,
  );
});

test("a team with no row still has its line", () => {
  assert.equal(
    networkLogsCsv(["at"], [{ ...match, rows: [] }], [], "guard").split(
      "\n",
    )[1],
    `${WHO},""`,
  );
});

test("what was searched and what is missing are said on top", () => {
  const lines = networkLogsCsv(
    ["at"],
    [match],
    ["Searched", "Cut here"],
    "guard",
  ).split("\n");
  assert.deepEqual(lines.slice(0, 2), ['\ufeff"Searched"', '"Cut here"']);
  assert.match(lines[2]!, /^"team"/);
});

test("a value from the traffic never opens as a formula, and the file says it was changed", () => {
  for (const [path, cell] of [
    ["=1+1", "'=1+1"],
    ["+1", "'+1"],
    ["-1", "'-1"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["\t=1", "'\t=1"],
    ["  =1", "'  =1"],
    // A spreadsheet that splits on semicolons starts a cell there.
    ["/a;=1", "/a;'=1"],
    ['/a;"=1', `/a;'""=1`],
    ["/a\n=1", "/a\n'=1"],
    ["/a-b?c=d", "/a-b?c=d"],
  ] as const) {
    const csv = networkLogsCsv(
      ["path"],
      [{ ...match, rows: [{ ...match.rows[0]!, path }] }],
      [],
      "guard",
    );
    assert.ok(csv.endsWith(`${WHO},"${cell}"`), csv);
    assert.equal(csv.includes('"guard"'), path !== cell);
  }
});
