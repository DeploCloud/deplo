import { test } from "node:test";
import assert from "node:assert/strict";

import { inputVariables, missingInputs, withoutInputs } from "./inputs";

const inputs = [
  { env: "API_KEY", label: "API key", help: "Your key.", secret: true },
  { env: "SITE", label: "Site", help: "The site to watch.", secret: false },
];

test("an input with only spaces is still missing", () => {
  assert.deepEqual(
    missingInputs(inputs, { API_KEY: "  ", SITE: "a.com" }).map((i) => i.env),
    ["API_KEY"],
  );
});

test("inputs replace the template's empty variables of the same name", () => {
  const env = [
    { key: "API_KEY", value: "" },
    { key: "MODEL", value: "small" },
  ];
  assert.deepEqual(
    [
      ...withoutInputs(env, inputs),
      ...inputVariables(inputs, { API_KEY: " k ", SITE: "a.com" }),
    ],
    [
      { key: "MODEL", value: "small" },
      { key: "API_KEY", value: "k", secret: true },
      { key: "SITE", value: "a.com", secret: false },
    ],
  );
});
