import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const part = readFileSync(
  join(process.cwd(), "scripts/install/shared/docker-install.sh"),
  "utf8",
);

// curl answers `body`; what runs it prints, and a refusal exits 1.
function install(body: string, sha?: string): string {
  const stubs = `
exec 9>&1
UI_LOG=/dev/null
ok() { :; }; note() { :; }; spin_start() { :; }
spin_ok() { echo "installed"; }; spin_err() { echo "refused"; }
systemctl() { :; }
command() { return 1; }
curl() {
  while [ $# -gt 0 ]; do [ "$1" = -o ] && printf '%s' '${body}' >"$2"; shift; done
}
`;
  const pin = sha ? `DOCKER_INSTALL_SHA256=${sha}\n` : "";
  return execFileSync(
    "bash",
    [
      "-c",
      `set -euo pipefail\n${stubs}\n${part}\n${pin}(ensure_docker) || true`,
    ],
    { encoding: "utf8" },
  );
}

test("a Docker script that is not the reviewed one never runs", () => {
  const out = install("echo ran");
  assert.match(out, /refused/);
  assert.doesNotMatch(out, /^ran$/m);
});

test("the reviewed Docker script runs", () => {
  const sha = execFileSync("sha256sum", {
    input: "echo ran",
    encoding: "utf8",
  });
  assert.match(install("echo ran", sha.split(" ")[0]), /^ran\ninstalled$/m);
});
