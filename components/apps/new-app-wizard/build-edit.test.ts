import { test } from "node:test";
import assert from "node:assert/strict";

import { buildConfigFor } from "@/lib/frameworks";
import { buildEdit } from "./build-edit";

const shown = {
  ...buildConfigFor({ methodAuto: true }),
  buildCommand: "bun run build",
  startCommand: "bun run start",
};

test("a cleared command means work it out, never skip the step", () => {
  assert.deepEqual(buildEdit(shown, { ...shown, buildCommand: "" }), {
    buildCommand: null,
  });
});

test("editing one field leaves the detected ones following the repository", () => {
  assert.deepEqual(buildEdit(shown, { ...shown, port: 8080 }), { port: 8080 });
  assert.deepEqual(buildEdit(shown, shown), {});
});
