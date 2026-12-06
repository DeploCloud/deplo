// At each stable release: its contract becomes the baseline, the break list starts empty, and
// its last migration becomes the database a failed update rolls back onto.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";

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

const journal = JSON.parse(
  readFileSync("lib/db/migrations/meta/_journal.json", "utf8"),
);
writeFileSync(
  "lib/db/previous-stable.json",
  JSON.stringify(
    {
      version: JSON.parse(readFileSync("package.json", "utf8")).version,
      lastMigration: journal.entries.at(-1).tag.slice(0, 4),
    },
    null,
    2,
  ) + "\n",
);
