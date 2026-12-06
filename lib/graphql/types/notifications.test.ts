import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildSchema, parse, validate } from "graphql";

const schema = buildSchema(
  readFileSync(new URL("../schema.graphql", import.meta.url), "utf8"),
);
const errors = (input: string) =>
  validate(
    schema,
    parse(`mutation { saveNotificationChannel(input: ${input}) { id } }`),
  ).map((e) => e.message);

test("a channel input refuses an alert or kind it does not know (API-06)", () => {
  assert.deepEqual(
    errors(`{ kind: discord, alerts: [deployment_failed] }`),
    [],
  );
  assert.match(
    errors(`{ kind: discord, alerts: [deploy_failed] }`).join(),
    /deploy_failed/,
  );
  assert.match(errors(`{ type: discord }`).join(), /type/);
});
