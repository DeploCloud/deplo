import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSchema, findBreakingChanges } from "graphql";

import { MCP_TOOLS } from "../mcp/tools/catalog";
import { BREAKS } from "./breaks";
import { mcpBreaks, mcpContract, type McpContract } from "./mcp-contract";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");

const breaks = [
  ...findBreakingChanges(
    buildSchema(read("./stable.graphql")),
    buildSchema(read("../graphql/schema.graphql")),
  ).map((c) => c.description),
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
