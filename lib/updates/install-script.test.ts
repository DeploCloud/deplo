import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  bash,
  shellFn,
} from "../agent/install-script/install-script-test-helpers";
import { installOneLiner, INSTALL_URL } from "./install-script";

test("the update one-liner runs the installer, no flags", () => {
  assert.equal(installOneLiner(), `curl -fsSL ${INSTALL_URL} | bash`);
  assert.ok(INSTALL_URL.endsWith("/install.sh"));
  assert.ok(INSTALL_URL.startsWith("https://"));
});

test("install.sh updates in place when Deplo is already there", async () => {
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  assert.match(
    script,
    /MODE="update"/,
    "install.sh no longer has an update mode - the panel's one-liner would reinstall",
  );
  assert.match(script, /\[ -f "\$ENV_FILE" \] && MODE="update"/);
  assert.match(script, /DEPLO_VERSION="\$\{DEPLO_VERSION:-latest\}"/);
});

test("a run that finishes an interrupted install does not call itself an update", async () => {
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  const from = script.indexOf('\nMODE="install"\n');
  const mode = script.slice(from, script.indexOf("\n\n", from));
  const titles = script.slice(
    script.indexOf('if [ "$CHECK_ONLY" = true ]; then\n  ui_title'),
  );
  const title = titles.slice(0, titles.indexOf("\nfi\n") + 3);
  const card = script.slice(script.indexOf("TOTAL=$(( SECONDS - UI_T0 ))"));
  const dir = await mkdtemp(join(tmpdir(), "deplo-mode-"));
  const run = async () =>
    bash(`set -euo pipefail
ENV_FILE=${dir}/.env; STATE_FILE=${dir}/state; CHECK_ONLY=false; VERSION_LABEL=v1; UI_T0=0
ui_title(){ echo "$*"; }; card_open(){ echo "$*"; }
${await shellFn("install.sh", "state_get")}
${mode}
${title}
echo installed_at=now > "$STATE_FILE"
${card.slice(0, card.indexOf("\nfi\n") + 3)}
`);
  try {
    assert.match(await run(), /^Deplo Installer[^]*Deplo installed in/);
    assert.match(await run(), /^Deplo Installer[^]*Deplo installed in/);
    await rm(join(dir, "state"));
    await writeFile(join(dir, ".env"), "DEPLO_SECRET=x\n");
    assert.match(
      await run(),
      /^Deplo Installer - v1 Finishes[^]*Deplo installed in/,
    );
    assert.match(await run(), /^Deplo Updater[^]*Deplo updated in/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the installer's only question is the takeover", async () => {
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  const prompts = script.match(/ask "[^"]+"/g) ?? [];
  assert.deepEqual(
    prompts.map((p) => p.slice(5, -1)),
    ["Migrate off $FOREIGN_LABEL and let Deplo replace it? [y/N]"],
    "the one-liner must ask nothing but the takeover - a domain goes on --domain",
  );
});

test("no flag leaves the setup open to whoever arrives first", async () => {
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  assert.doesNotMatch(script, /public-setup|PUBLIC_SETUP/);
  assert.doesNotMatch(script, /echo "DEPLO_SETUP_KEY="$/m);
  // An empty key left by an older install is replaced, not kept.
  assert.match(script, /grep -q '\^DEPLO_SETUP_KEY=\.'/);
});

test("--owner-email and --owner-password create the owner, the password kept off every record", async () => {
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  assert.match(script, /--owner-email\) +OWNER_EMAIL="\$\{2:-\}"; shift ;;/);
  assert.match(
    script,
    /--owner-password\) OWNER_PASSWORD="\$\{2:-\}"; shift ;;/,
  );
  assert.match(script, /--owner-email and --owner-password go together/);
  // The transcript logs the arguments; the value after --owner-password is hidden.
  assert.match(
    script,
    /\[ "\$prev" = --owner-password \]; then LOG_ARGS\+=\("<hidden>"\)/,
  );
  assert.match(script, /^ui_init \$\{LOG_ARGS\[@\]/m);
  // From the environment it never reaches the process list, and the sudo re-run carries it there too.
  assert.match(script, /^OWNER_PASSWORD="\$\{DEPLO_OWNER_PASSWORD:-\}"$/m);
  assert.match(
    script,
    /DEPLO_OWNER_PASSWORD="\$OWNER_PASSWORD" exec sudo -E bash "\$\{BASH_SOURCE\[0\]\}" \$\{RERUN_ARGS\[@\]/,
  );
  // On stdin to the bundled tool, with the trace off around it.
  assert.match(
    script,
    /trace_off\n\s+OWNER_OUT="\$\(printf '%s' "\$OWNER_PASSWORD" \|\n\s+\/usr\/local\/bin\/deplo recover bootstrap-owner "\$OWNER_EMAIL"/,
  );
  for (const line of script.split("\n"))
    if (line.includes("$OWNER_PASSWORD") && !line.includes("printf '%s'"))
      assert.match(
        line,
        /-n "\$OWNER_PASSWORD"|-z "\$OWNER_PASSWORD"|#OWNER_PASSWORD|DEPLO_OWNER_PASSWORD="\$OWNER_PASSWORD" exec/,
      );
});

test("install.sh runs with no domain given", async () => {
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  assert.match(script, /^DEPLO_DOMAIN="\$\{DEPLO_DOMAIN:-\}"$/m);
});

test("the setup link is never printed inside the summary card", async () => {
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  assert.ok(
    !script.includes('card_kv "Set up"'),
    "the card would cut the key off the link",
  );
  assert.ok(
    script.includes(`Open %b%s%b and %s.\\n' "$C_ACC" "$(first_url)"`),
    "nothing prints it whole",
  );
});

test("install.sh rotates the logs every install and update appends to, and uninstall.sh takes that away", async () => {
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  assert.match(
    script,
    /cat > \/etc\/logrotate\.d\/deplo <<'EOF'\n\/var\/log\/deplo-install\.log \/var\/log\/deplo-update\.log \{[^}]*copytruncate/,
  );
  const uninstall = await readFile(join(process.cwd(), "uninstall.sh"), "utf8");
  assert.match(uninstall, /run rm -f \/etc\/logrotate\.d\/deplo/);
});
