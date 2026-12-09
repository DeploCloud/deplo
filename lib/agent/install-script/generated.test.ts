import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { INSTALLERS, render } from "../../../scripts/install/build";

test("every installer is exactly what its parts build", () => {
  for (const [out, entry] of Object.entries(INSTALLERS))
    assert.equal(
      readFileSync(out, "utf8").replaceAll("\r\n", "\n"),
      render(entry),
      `${out} drifted from scripts/install/: run bun run gen:installers`,
    );
});

test("an include the build cannot resolve fails it", () => {
  const dir = mkdtempSync(join(tmpdir(), "deplo-build-"));
  try {
    const entry = join(dir, "entry.sh");
    writeFileSync(
      entry,
      "#!/usr/bin/env bash\r\n# @include  scripts/install/shared/ui.sh\r\n",
    );
    assert.throws(() => render(entry), /unresolved/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
