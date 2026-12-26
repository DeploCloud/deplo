import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { bash } from "./install-script-test-helpers";

test("no unquoted heredoc runs a command it did not mean to", async () => {
  for (const name of ["install-agent.sh", "install.sh", "uninstall.sh"]) {
    const text = await readFile(join(process.cwd(), name), "utf8").catch(
      () => "",
    );
    if (!text) continue;
    let delim: string | null = null;
    let expands = false;
    text.split("\n").forEach((line, i) => {
      if (delim === null) {
        const m =
          /<<-?\s*(?:'([A-Za-z_][A-Za-z0-9_]*)'|"?([A-Za-z_][A-Za-z0-9_]*)"?)\s*$/.exec(
            line,
          );
        if (m) {
          delim = m[1] ?? m[2];
          expands = m[1] === undefined;
        }
        return;
      }
      if (line.trim() === delim) {
        delim = null;
        return;
      }
      if (!expands) return;
      const live = line.replace(/\\[`$]/g, "");
      assert.ok(
        !live.includes("`") && !live.includes("$("),
        `${name}:${i + 1} substitutes a command inside a heredoc: ${line.trim()}`,
      );
    });
  }
});

test("a flag that ends the command without its value says so", async () => {
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  const from = script.indexOf('ORIG_ARGS=("$@")');
  const loop = script.slice(from, script.indexOf("\ndone\n", from) + 6);
  const run = (args: string) =>
    bash(`trap 'exit 0' EXIT
set -Eeuo pipefail
ui_init() { :; }; err() { echo "err $1"; }
set -- ${args}
${loop}
echo "domain $DEPLO_DOMAIN"`);
  assert.equal(await run("--domain"), "err --domain needs a value.\n");
  assert.equal(await run("--domain panel.acme.com"), "domain panel.acme.com\n");
});
