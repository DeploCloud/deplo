import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { refusalReason, UPDATE_REFUSED } from "../../db/update-stops";
import { bash, shellFn } from "./install-script-test-helpers";

const A = "0.6.0";
const B = "0.7.0";
// The one line a release that refuses to start logs, once per restart (ADR-0041).
const REFUSAL = refusalReason(A);
const IMAGE = (v: string) => `ghcr.io/deplocloud/deplo:${v}`;

// The failed version's container: its log until `up -d` recreates it, then a fresh one.
async function rollBack(opts: {
  logs: string[];
  comesBack?: boolean;
  then?: string;
}) {
  const dir = await mkdtemp(join(tmpdir(), "deplo-rollback-"));
  try {
    await writeFile(
      join(dir, "docker-compose.yml"),
      `services:\n  deplo:\n    image: ${IMAGE(B)}\n`,
    );
    await writeFile(join(dir, "logs"), opts.logs.join("\n") + "\n");
    const fns = await Promise.all(
      [
        "leave_refused_note",
        "put_back_stacks",
        "roll_back_update",
        "panel_started",
      ].map((n) => shellFn("install.sh", n)),
    );
    return await bash(`set -Eeuo pipefail
trap 'echo "on_err line $LINENO"' ERR
exec 9>/dev/null
DEPLO_DIR=${dir}; ENV_FILE=${dir}/.env; DUMP_PATH=""; TRAEFIK_COMPOSE=${dir}/traefik.yml
REFUSED_NOTE=${dir}/data/refused-update; STEP_NOTE=${dir}/data/update-step; UPDATE_STEP=start
DEPLO_VERSION=${B}; DEPLO_IMAGE=${IMAGE(B)}; PREV_IMAGE=${IMAGE(A)}
warn() { echo "warn: $1"; }; note() { echo "note: $1"; }; ok() { echo "ok: $1"; }
state_set() { echo "state $1=$2"; }
docker() {
  case "$*" in
    *" logs "*) cat ${dir}/logs >&2 ;;
    *" up -d"*) : >${dir}/logs ;;
  esac
}
wait_for_panel() { ${opts.comesBack === false ? "return 1" : "return 0"}; }
${fns.join("\n")}
roll_back_update && echo "rolled back" || echo "rollback failed"
${opts.then ?? ""}
echo "--- note"; cat ${dir}/data/refused-update 2>/dev/null || echo "(none)"
echo "--- compose"; grep 'image:' ${dir}/docker-compose.yml
`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const noteOf = (out: string) =>
  out.split("--- note\n")[1].split("--- compose")[0];

test("a refused update goes back to the previous version and leaves the panel the version and the reason", async () => {
  const out = await rollBack({
    logs: [
      `deplo-1  | ${UPDATE_REFUSED}${refusalReason("0.5.0")}`,
      `deplo-1  | ${UPDATE_REFUSED}${REFUSAL}`,
      `deplo-1  | Error: An error occurred while loading instrumentation hook: ${REFUSAL}`,
      `deplo-1  | 2026-10-27T14:00:05.120Z ${UPDATE_REFUSED}${REFUSAL}`,
      "deplo-1  |     at migrateOnBoot (/app/server.js:1:1)",
    ],
  });
  assert.match(out, /^rolled back$/m);
  assert.ok(out.includes(`\nnote: ${REFUSAL}\n`), out);
  assert.ok(out.endsWith(`--- compose\n    image: ${IMAGE(A)}\n`), out);
  const note = noteOf(out);
  assert.ok(note.startsWith(`version=${B}\nreason=${REFUSAL}\nat=`), note);
  assert.match(note, /\nat=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\nstep=start\n$/);
});

test("a version that crashed without refusing still leaves a note, in plain words", async () => {
  const out = await rollBack({
    logs: ["deplo-1  | Error: relation already exists"],
    comesBack: false,
  });
  assert.match(out, /^rollback failed$/m);
  assert.ok(
    noteOf(out).startsWith(
      `version=${B}\nreason=The new version did not start, so Deplo went back to the one that was running.\nat=`,
    ),
  );
});

test("the note stays until an update succeeds", async () => {
  const out = await rollBack({
    logs: [`${UPDATE_REFUSED}${REFUSAL}`],
    then: "DEPLO_VERSION=0.6.0; panel_started",
  });
  assert.match(out, /^state version=0\.6\.0$/m);
  assert.equal(noteOf(out), "(none)\n");
});

// An update that dies before the new version runs, as the preflight does on a port it misreads.
async function stopped(setup: string) {
  const dir = await mkdtemp(join(tmpdir(), "deplo-stopped-"));
  try {
    const fns = await Promise.all(
      ["leave_refused_note", "ui_on_exit", "err", "ui_cleanup"].map((n) =>
        shellFn("install.sh", n),
      ),
    );
    return await bash(`REFUSED_NOTE=${dir}/data/refused-update
ui_log() { :; }; spin_kill() { :; }; on_err() { exit "$2"; }
UI_UNICODE=0; UI_TTY=0; C_ERR=; C_OFF=
${fns.join("\n")}
( trap ui_cleanup EXIT; DEPLO_VERSION=${B}; ${setup}
  err "Port 3000 is already in use by somebody."; err "Preflight found 1 blocking problem."; exit 1 ) 2>/dev/null || true
cat ${dir}/data/refused-update 2>/dev/null || echo "(none)"
`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("an update that stops before the new version runs leaves the panel its first error", async () => {
  const note = await stopped("MODE=update");
  assert.ok(
    note.startsWith(
      `version=${B}\nreason=Port 3000 is already in use by somebody.\nat=`,
    ),
    note,
  );
});

test("a first install, a --check and a rollback already noted leave no second note", async () => {
  assert.equal(await stopped("MODE=install"), "(none)\n");
  assert.equal(await stopped("MODE=update; CHECK_ONLY=true"), "(none)\n");
  assert.equal(await stopped("MODE=update; REFUSED_LEFT=1"), "(none)\n");
});

async function steps(setup: string) {
  const dir = await mkdtemp(join(tmpdir(), "deplo-step-"));
  try {
    return await bash(`set -Eeuo pipefail
STEP_NOTE=${dir}/data/update-step
${await shellFn("install.sh", "update_step")}
${setup.replaceAll("DIR", dir)}
cat ${dir}/data/* 2>/dev/null || echo "(none)"
`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("an update leaves the panel the step it is on, and nothing else does", async () => {
  assert.match(
    await steps(
      "MODE=update; mkdir DIR/data; update_step check; update_step backup",
    ),
    /^step=backup\nat=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\n$/,
  );
  assert.equal(await steps("MODE=install; update_step check"), "(none)\n");
  assert.equal(
    await steps("MODE=update; CHECK_ONLY=true; update_step check"),
    "(none)\n",
  );
});

test("a step that cannot be written never stops the update", async () => {
  assert.equal(await steps("MODE=update; update_step check"), "(none)\n");
});

test("a rollback puts back both stacks as the update found them, not only the image", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-stacks-"));
  try {
    const panel = join(dir, "docker-compose.yml");
    const proxy = join(dir, "traefik.yml");
    const stack = (v: string, extra = "") =>
      `services:\n  postgres:\n    image: postgres:16-alpine\n  deplo:\n    image: ${IMAGE(v)}\n${extra}`;
    const USERNS = '    userns_mode: "host"\n';
    await writeFile(`${panel}.before`, stack(A, USERNS));
    await writeFile(panel, stack(B));
    await writeFile(`${proxy}.before`, USERNS);
    await writeFile(proxy, "new\n");
    const run = async () =>
      bash(`set -Eeuo pipefail
DEPLO_DIR=${dir}; TRAEFIK_COMPOSE=${proxy}; PREV_IMAGE=${IMAGE(A)}
traefik_configs() { :; }; traefik_up() { echo "proxy restarted"; }
${await shellFn("install.sh", "put_back_stacks")}
put_back_stacks`);
    assert.equal(await run(), "proxy restarted\n");
    assert.equal(await readFile(panel, "utf8"), stack(A, USERNS));
    assert.equal(await readFile(proxy, "utf8"), USERNS);

    // A proxy the update did not change is left running.
    await writeFile(`${proxy}.before`, USERNS);
    assert.equal(await run(), "");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("only a dashboard that answered before the update is held to answer after it", async () => {
  const asked = async (setup: string) =>
    bash(`set -Eeuo pipefail
PROXY_ANSWERED=false; PANEL_HOST=new.acme.com
live_panel_route() { echo old.acme.com; }
panel_answers_on_443() { [ "$PANEL_HOST" = old.acme.com ]; }
${setup}
${await shellFn("install.sh", "note_proxy_answers")}
note_proxy_answers; echo "$PROXY_ANSWERED $PANEL_HOST"`);
  assert.equal(await asked("MODE=update"), "true new.acme.com\n");
  assert.equal(await asked("MODE=install"), "false new.acme.com\n");
  assert.equal(
    await asked("MODE=update; live_panel_route() { :; }"),
    "false new.acme.com\n",
  );
});
