import { test } from "node:test";
import assert from "node:assert/strict";
import type { GraphQLEnumType } from "graphql";

import { schema } from "../../schema";

test("every status a migration run is stored with reads back over the API", () => {
  const status = schema.getType("MigrationRunStatus") as GraphQLEnumType;
  const stored = [
    "queued",
    "running",
    "done",
    "failed",
    "stopped",
    "reverted",
    "partly-reverted",
  ];
  assert.deepEqual(
    stored.map((s) => status.serialize(s)),
    [
      "queued",
      "running",
      "done",
      "failed",
      "stopped",
      "reverted",
      "partly_reverted",
    ],
  );
});
