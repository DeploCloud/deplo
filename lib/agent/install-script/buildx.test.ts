import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const part = readFileSync(
  join(process.cwd(), "scripts/install/shared/buildx.sh"),
  "utf8",
);

// `has` is the package that exists in this server's repositories.
function run(has: string, there = false): string {
  return execFileSync(
    "bash",
    [
      "-c",
      `set -euo pipefail
exec 9>/dev/null
HAVE=${there}
ok() { echo "ok"; }; note() { :; }; spin_start() { :; }
spin_ok() { echo "installed"; }; spin_warn() { echo "warned"; }
docker() { $HAVE && echo "github.com/docker/buildx v0.1"; }
apt-get() {
  [ "$1" = install ] || return 0
  echo "asked \${!#}"  >&2
  [ "\${!#}" = "${has}" ] && HAVE=true
}
${part}
ensure_buildx
echo end`,
    ],
    { encoding: "utf8" },
  );
}

test("a server with Docker and no Buildx gets it, whoever packages Docker", () => {
  assert.equal(run("docker-buildx-plugin"), "installed\nend\n");
  assert.equal(run("docker-buildx"), "installed\nend\n");
});

test("Buildx that is there is left alone, and one that cannot come ends nothing", () => {
  assert.equal(run("", true), "ok\nend\n");
  assert.equal(run("nothing"), "warned\nend\n");
});
