import { test } from "node:test";
import assert from "node:assert/strict";

import { portFor } from "./ports";

const proj = (build: number) => ({ build: { port: build } });

test("portFor reads build.port", () => {
  assert.equal(portFor(proj(3000)), 3000);
});
