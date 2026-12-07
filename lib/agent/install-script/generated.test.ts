import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { INSTALLERS, render } from "../../../scripts/install/build";

test("every installer is exactly what its parts build", () => {
  for (const [out, entry] of Object.entries(INSTALLERS))
    assert.equal(
      readFileSync(out, "utf8"),
      render(entry),
      `${out} drifted from scripts/install/: run bun run gen:installers`,
    );
});
