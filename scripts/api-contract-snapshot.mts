// At each stable release: its contract becomes the baseline and the break list starts empty.
import { copyFileSync, writeFileSync } from "node:fs";

import { mcpContract } from "../lib/api-contract/mcp-contract";
import { MCP_TOOLS } from "../lib/mcp/tools/catalog";

copyFileSync("lib/graphql/schema.graphql", "lib/api-contract/stable.graphql");
writeFileSync(
  "lib/api-contract/stable-mcp.json",
  JSON.stringify(mcpContract(MCP_TOOLS), null, 2) + "\n",
);
writeFileSync(
  "lib/api-contract/breaks.ts",
  `// Every API break since the last stable release, with why. The release notes list them under Breaking.
// https://deplo.build/docs/api-reference/stability
export const BREAKS: Record<string, string> = {};
`,
);
