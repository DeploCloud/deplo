import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { openapi, schemas } from "./contract";
import { ROOT } from "./host";

// The module lives in its own repo, cloned beside this one; its copy is one JSON file.
const THEIRS = join(ROOT, "../../../deplo-whmcs/tests/contract.json");

/** Without the words for people, and with every `$ref` written as one file has it. */
const rules = (contract: object, refs: [from: string, to: string]) =>
  JSON.parse(JSON.stringify(contract), (key, v) =>
    key === "$ref"
      ? v.replace(...refs)
      : ["description", "summary", "example"].includes(key) &&
          (typeof v === "string" || key === "example")
        ? undefined
        : v,
  );

test(
  "the WHMCS module is tested against the contract our answers follow",
  { skip: !existsSync(THEIRS) && "deplo-whmcs is not beside this checkout" },
  () => {
    const inOne = "#/components/schemas/";
    const ours = rules(openapi, ["schemas.yaml#/", inOne]);
    ours.components.schemas = rules(schemas, ["#/", inOne]);
    const theirs = JSON.parse(readFileSync(THEIRS, "utf8"));
    assert.deepEqual(ours, rules(theirs, ["", ""]));
  },
);
