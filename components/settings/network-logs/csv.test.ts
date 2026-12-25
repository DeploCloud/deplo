import { test } from "node:test";
import assert from "node:assert/strict";

import { networkLogsCsv } from "./csv";

const match = {
  teamName: "Acme",
  name: "web",
  since: null,
  rows: [
    { at: "2026-12-20T10:00:00.000Z", serverName: "eu-1", path: "/", bytes: 5 },
  ],
};
const withPath = (path: string) =>
  networkLogsCsv(
    ["at", "path"],
    [{ ...match, rows: [{ ...match.rows[0]!, path }] }],
    [],
  )
    .split("\n")
    .slice(1)
    .join("\n");

test("one line per row, with who it belongs to", () => {
  assert.equal(
    networkLogsCsv(["at", "path", "bytes"], [match], []),
    '"team","service","since","at","path","bytes"\n"Acme","web","","2026-12-20T10:00:00.000Z","/","5"',
  );
});

test("a team with no row still has its line", () => {
  assert.equal(
    networkLogsCsv(["at"], [{ ...match, rows: [] }], []).split("\n")[1],
    '"Acme","web","",""',
  );
});

test("what is missing from the results is said on top", () => {
  const [first, second] = networkLogsCsv(["at"], [match], ["Cut here"]).split(
    "\n",
  );
  assert.equal(first, '"Cut here"');
  assert.match(second!, /^"team"/);
});

test("a value from the traffic never opens as a formula", () => {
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
  ])
    assert.equal(
      withPath(path!),
      `"Acme","web","","2026-12-20T10:00:00.000Z","${cell}"`,
    );
});
