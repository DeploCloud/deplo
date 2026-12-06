import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSchema, findBreakingChanges } from "graphql";

import { MCP_TOOLS } from "../mcp/tools/catalog";
import { BREAKS } from "./breaks";
import { isExperimentalBreak } from "./experimental";
import { mcpBreaks, mcpContract, type McpContract } from "./mcp-contract";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const stable = buildSchema(read("./stable.graphql"));
const breaks = [
  ...findBreakingChanges(stable, buildSchema(read("../graphql/schema.graphql")))
    .map((c) => c.description)
    .filter((d) => !isExperimentalBreak(stable, d)),
  ...mcpBreaks(
    JSON.parse(read("./stable-mcp.json")) as McpContract,
    mcpContract(MCP_TOOLS),
  ),
];

test("every API break since the last stable release is listed with why", () => {
  assert.deepEqual(
    breaks.filter((b) => !(b in BREAKS)),
    [],
    "keep the old name working, or add the break to lib/api-contract/breaks.ts",
  );
});

test("breaks.ts lists only what really breaks", () => {
  assert.deepEqual(
    Object.keys(BREAKS).filter((b) => !breaks.includes(b)),
    [],
  );
});

test("a free-text MCP input that becomes a list of values is a break", () => {
  const input = { required: false, type: "string" };
  assert.deepEqual(
    mcpBreaks({ t: { x: input } }, { t: { x: { ...input, enum: ["a"] } } }),
    ["MCP tool t input x now accepts only listed values."],
  );
});

test("a break on what the stable release called Experimental: needs no entry", () => {
  const sdl = (trial: string, b: string) =>
    buildSchema(`
      type Query {
        kept: Int
        """${trial}"""
        trial: Int
      }
      enum Kind {
        a
        """${b}"""
        b
      }
    `);
  const old = sdl("Experimental: may change.", "Experimental: a trial value.");
  const now = buildSchema(`type Query { kept: Int } enum Kind { a }`);
  const found = findBreakingChanges(old, now).map((c) => c.description);
  assert.equal(found.length, 2);
  assert.deepEqual(
    found.filter((d) => !isExperimentalBreak(old, d)),
    [],
  );
  const plain = sdl("Stable.", "Stable.");
  assert.equal(
    findBreakingChanges(plain, now)
      .map((c) => c.description)
      .filter((d) => !isExperimentalBreak(plain, d)).length,
    2,
  );
});
