import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bash } from "./install-script-test-helpers";

// `deplo update` on a host whose stored installer says OLD, with curl answering as `download`.
async function update(download: "good" | "broken" | "cut") {
  const dir = await mkdtemp(join(tmpdir(), "deplo-update-"));
  try {
    const bin = join(dir, "bin");
    await mkdir(bin);
    await writeFile(join(dir, "install.sh"), '#!/bin/bash\necho "OLD $*"\n', {
      mode: 0o700,
    });
    const body = {
      good: `printf '#!/bin/bash\\necho "NEW $*"\\n' > "$out"`,
      broken: `printf '#!/bin/bash\\nif then\\n' > "$out"`,
      cut: `printf '#!/bin/bash\\necho "NE' > "$out"; exit 18`,
    }[download];
    await writeFile(
      join(bin, "curl"),
      `#!/bin/bash\nwhile [ $# -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done\n${body}\n`,
      { mode: 0o755 },
    );
    const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
    const from = script.indexOf("write_deplo_cli() {");
    const cli = script
      .slice(from, script.indexOf("\nwrite_deplo_cli\n", from))
      .replaceAll("/usr/local/bin/deplo", join(dir, "deplo"));
    await bash(`DEPLO_DIR=${dir}; ENV_FILE=${dir}/.env; BACKUP_DIR=${dir}/backups
STATE_FILE=${dir}/.install-state; INSTALLER_URL=https://deplo.build/install.sh
${cli}
write_deplo_cli`);
    const out = execFileSync(join(dir, "deplo"), ["update", "--yes"], {
      env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` },
      encoding: "utf8",
    });
    const left = (await readdir(dir)).filter((f) => f.startsWith(".install"));
    return { out, left };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("deplo update runs the installer it just downloaded", async () => {
  const { out, left } = await update("good");
  assert.equal(out, "NEW --yes\n");
  assert.deepEqual(left, []);
});

test("a download that does not parse never replaces the stored installer", async () => {
  const { out, left } = await update("broken");
  assert.equal(out, "OLD --yes\n");
  assert.deepEqual(left, []);
});

test("a download cut short never replaces the stored installer", async () => {
  const { out, left } = await update("cut");
  assert.equal(out, "OLD --yes\n");
  assert.deepEqual(left, []);
});
