import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { buildSchema, parse, validate } from "graphql";

import {
  RENAME_SERVER,
  ServerRenameProvider,
  ServerTitle,
} from "@/app/(dashboard)/[team]/settings/servers/[id]/server-title";
import { renderServerView } from "./server-test-helpers";

test("the inline rename sends a document the API accepts", () => {
  const schema = buildSchema(
    readFileSync("lib/graphql/schema.graphql", "utf8"),
  );
  assert.deepEqual(validate(schema, parse(RENAME_SERVER)), []);
});

test("the header title shows the server's name until a rename starts", () => {
  const html = renderServerView(
    createElement(
      ServerRenameProvider,
      { serverId: "srv_one", name: "eu-west-1" } as Parameters<
        typeof ServerRenameProvider
      >[0],
      createElement(ServerTitle),
    ),
  );
  assert.equal(html, "eu-west-1");
});
