import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { bash } from "./install-script-test-helpers";

const STUBS = `set -Eeuo pipefail
ok() { echo "ok: $1"; }; skip() { :; }; spin_start() { :; }; spin_kill() { :; }
pf_warn() { echo "warn: $1"; }; pf_fail() { echo "fail: $1 $2"; }
FIRST_INSTALL=false; TAKEOVER_WORKER=false; NAT64_PENDING=false`;

async function part(from: string, to: string): Promise<string> {
  const script = await readFile("install.sh", "utf8");
  const start = script.indexOf(from);
  const end = script.indexOf(to, start);
  assert.ok(start > 0 && end > start, `${from} not found in install.sh`);
  return script.slice(start, end);
}

test("an update asks for the room its image takes, not a whole install's", async () => {
  const check = await part("DISK_NEED=8", "\n# Docker -");
  const run = (free: number, vars = "") =>
    bash(`${STUBS}; ${vars}
df() { printf 'head\\n/dev/sda1 1G 1G ${free}G\\n'; }
${check}`);
  assert.match(await run(5, "FIRST_INSTALL=true"), /^fail: .* need 8 GB/);
  assert.match(await run(5), /^warn: 5 GB free/);
  assert.match(await run(3), /^fail: .* need 4 GB/);
  assert.match(await run(1, "TAKEOVER_WORKER=true"), /^warn: 1 GB free/);
});

test("a takeover's worker carries on without the registry", async () => {
  const check = await part("# Reachability -", "\n# The IPv4 is asked");
  const run = (vars = "") =>
    bash(`${STUBS}; ${vars}
docker() { :; }; can_reach() { return 1; }
${check}`);
  assert.match(await run(), /^fail: Cannot reach: ghcr\.io/);
  assert.match(
    await run("TAKEOVER_WORKER=true"),
    /^warn: Cannot reach: ghcr\.io/,
  );
});

test("an update that cannot tell what is new stops, and a first install goes on", async () => {
  const check = await part("# Reachability -", "\n# The IPv4 is asked");
  const run = (vars: string) =>
    bash(`${STUBS}; ${vars}
docker() { :; }; can_reach() { return 0; }
${check}`);
  assert.match(
    await run("VERSION_UNKNOWN=true"),
    /\nfail: GitHub did not say .* --version <version>/,
  );
  assert.doesNotMatch(
    await run("VERSION_UNKNOWN=true; FIRST_INSTALL=true"),
    /fail/,
  );
  assert.doesNotMatch(await run("VERSION_UNKNOWN=false"), /fail/);
  assert.doesNotMatch(await run(""), /fail/, "a version named by hand");
});
