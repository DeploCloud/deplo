import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bash } from "./install-script-test-helpers";

// From the pull to the panel answering, with docker and the panel stubbed.
async function start(setup: string) {
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  const part = script.slice(
    script.indexOf("# Pull the control-plane image first"),
    script.indexOf("# A host's provisioning names the owner"),
  );
  // The helpers in there are stubbed: only the order of the steps is under test.
  const steps = part.replace(/^(\w+)\(\) \{$/gm, "real_$1() {");
  const dir = await mkdtemp(join(tmpdir(), "deplo-start-"));
  try {
    return await bash(`set -Eeuo pipefail
exec 9>/dev/null
trap 'exit 0' EXIT
trap 'echo died' ERR
DEPLO_DIR=${dir}; ENV_FILE=${dir}/.env; PANEL_PORT=3000; UI_LOG=x; DUMP_PATH=
MODE=update; IMAGE_PINNED=false; DEPLO_IMAGE=deplo:2; PREV_IMAGE=deplo:1; VERSION_LABEL=v2
skip() { :; }; err() { echo "err $1"; }; note() { :; }; spin_start() { :; }; spin_ok() { echo "$1"; }
spin_err() { echo "err $1"; }
spin_run() { shift; "$@"; }
write_panel_compose() { echo "compose names $DEPLO_IMAGE"; }
panel_started() { echo started; }
update_step() { echo "step $1"; }
roll_back_update() { echo "rolled back to $PREV_IMAGE"; [ -z "$1" ] || echo "why $1"; }
keep_before() { :; }; wait_for_panel() { return 0; }
PANEL_HOST=deplo.acme.com; PROXY_ANSWERED=false; wait_for_proxy() { return 1; }
docker() { :; }
${setup}
${steps}
`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("an update whose containers cannot be started goes back to the version before", async () => {
  // The old panel can still answer: that is not the new version running.
  const out = await start(
    `docker() { case "$*" in *"up -d"*) return 1 ;; esac; }`,
  );
  assert.match(out, /^rolled back to deplo:1$/m);
  assert.doesNotMatch(out, /^started$/m);
});

test("a version that cannot be pulled is never written into the compose file", async () => {
  const out = await start(`docker() { [ "$1" != pull ]; }`);
  assert.match(out, /^err Could not pull deplo:2\.$/m);
  assert.doesNotMatch(out, /compose names/);
});

test("a version that starts is written, started and remembered", async () => {
  const out = await start("");
  assert.equal(
    out,
    "step download\ncompose names deplo:2\nstep restart\nstep start\nControl plane running\nstarted\n",
  );
});

test("an update that takes the dashboard off its address goes back, though the panel itself runs", async () => {
  const out = await start("PROXY_ANSWERED=true");
  assert.match(out, /^err .*no longer answers on https:\/\/deplo\.acme\.com$/m);
  assert.match(out, /^rolled back to deplo:1$/m);
  assert.match(out, /^why The new version did not answer on its address/m);
  assert.doesNotMatch(out, /^started$/m);

  const fine = await start(
    "PROXY_ANSWERED=true; wait_for_proxy() { return 0; }",
  );
  assert.match(fine, /^started$/m);
});
