import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rename,
  writeFile,
  chmod,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { bash } from "./install-script-test-helpers";

const OLD = "ghcr.io/deplocloud/deplo:0.8.4";
const NEW = "ghcr.io/deplocloud/deplo:0.9.0";

// A host after an update: the new image runs, and the copy taken before it names the old one.
async function host() {
  const dir = await mkdtemp(join(tmpdir(), "deplo-recover-"));
  const bin = join(dir, "bin");
  await mkdir(bin);
  await mkdir(join(dir, "backups"));
  await writeFile(
    join(dir, "docker-compose.yml"),
    `services:\n  postgres:\n    image: postgres:16-alpine\n  deplo:\n    image: ${NEW}\n`,
  );
  await writeFile(join(dir, ".env"), "");
  await writeFile(join(dir, ".install-state"), `image=${NEW}\nversion=0.9.0\n`);
  const dump = join(dir, "backups", "pre-update-20261201-000000.sql.gz");
  await writeFile(dump, gzipSync("-- the copy before the update\n"));
  await writeFile(dump.replace(/\.sql\.gz$/, ".image"), `${OLD}\n`);
  await writeFile(
    join(bin, "docker"),
    `#!/bin/bash
echo "$*" >> ${dir}/calls
case "$*" in
  *pg_dump*) echo "-- the database now" ;;
  *"-d deplo"*) cat >> ${dir}/restored ;;
esac
`,
  );
  await chmod(join(bin, "docker"), 0o755);
  // Up to its call: the CLI it writes holds functions of its own, closing at column 0.
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  const from = script.indexOf("write_deplo_cli() {");
  const cli = script
    .slice(from, script.indexOf("\nwrite_deplo_cli\n", from))
    .replaceAll("/usr/local/bin/deplo", join(dir, "deplo"));
  await bash(`DEPLO_DIR=${dir}; ENV_FILE=${dir}/.env; BACKUP_DIR=${dir}/backups
STATE_FILE=${dir}/.install-state; INSTALLER_URL=https://deplo.build/install.sh
${cli}
write_deplo_cli`);
  const run = (answer: string, ...copy: string[]) => {
    try {
      execFileSync(join(dir, "deplo"), ["recover", "database", ...copy], {
        input: `${answer}\n`,
        env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` },
        stdio: ["pipe", "pipe", "pipe"],
      });
      return 0;
    } catch (e) {
      return (e as { status: number }).status;
    }
  };
  const read = (f: string) => readFile(join(dir, f), "utf8").catch(() => "");
  return { dir, run, read };
}

test("without the typed confirmation nothing is touched", async () => {
  const h = await host();
  assert.equal(h.run("yes"), 1);
  assert.equal(
    await h.read("calls"),
    "",
    "not even a dump of the database now",
  );
  assert.match(
    await h.read("docker-compose.yml"),
    /image: ghcr.io\/deplocloud\/deplo:0\.9\.0/,
  );
});

test("a restore saves the database now, puts back the copy and its version", async () => {
  const h = await host();
  assert.equal(h.run("restore"), 0);
  const calls = (await h.read("calls")).split("\n");
  const at = (s: string) => calls.findIndex((c) => c.includes(s));
  assert.ok(at("pg_dump") >= 0, "the database as it is now is saved first");
  assert.ok(at("pg_dump") < at("stop deplo"));
  assert.ok(at("stop deplo") < at("DROP DATABASE deplo"));
  assert.ok(at("DROP DATABASE deplo") < at("up -d deplo"));
  assert.equal(await h.read("restored"), "-- the copy before the update\n");
  const compose = await h.read("docker-compose.yml");
  assert.match(compose, /image: postgres:16-alpine/);
  assert.match(compose, /image: ghcr.io\/deplocloud\/deplo:0\.8\.4/);
  // The next update starts from this version: a stale one sends it past the stops it needs.
  assert.equal(await h.read(".install-state"), `image=${OLD}\nversion=0.8.4\n`);
  const kept = (await readdir(join(h.dir, "backups"))).filter((f) =>
    /^before-restore-.*\.sql\.gz$/.test(f),
  );
  assert.equal(kept.length, 1);
});

test("undoing a restore puts back the version the database had", async () => {
  const h = await host();
  assert.equal(h.run("restore"), 0);
  const backups = join(h.dir, "backups");
  const kept = (await readdir(backups)).filter((f) =>
    f.startsWith("before-restore-"),
  );
  for (const f of kept)
    await rename(
      join(backups, f),
      join(backups, f.replace(/before-restore-[\d-]+/, "before-restore-1")),
    );
  assert.equal(h.run("restore", join(backups, "before-restore-1.sql.gz")), 0);
  assert.match(
    await h.read("docker-compose.yml"),
    /image: ghcr.io\/deplocloud\/deplo:0\.9\.0/,
    "a newer database under the older version is not the way back",
  );
});

test("an update cut while it copies the database leaves the last whole copy the newest", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deplo-dump-"));
  const backups = join(dir, "backups");
  await mkdir(backups);
  await writeFile(join(backups, "pre-update-20261201-000000.sql.gz"), "whole");
  const script = await readFile(join(process.cwd(), "install.sh"), "utf8");
  const part = script.slice(
    script.indexOf('PREV_IMAGE=""\nDUMP_PATH=""\n'),
    script.indexOf("# Compose-substituted vars are escaped"),
  );
  await bash(`( set -Eeuo pipefail
exec 9>/dev/null
MODE=update; DEPLO_DIR=${dir}; BACKUP_DIR=${backups}
state_get() { echo ${OLD}; }; spin_start() { :; }; spin_ok() { :; }; spin_warn() { :; }
docker() {
  case "$1" in
    ps) echo deplo-postgres-1 ;;
    exec) echo "-- half a copy"; sleep 0.2; kill -9 $BASHPID ;;
  esac
}
gzip() { cat; kill -9 "$SELF"; }
SELF=$BASHPID
${part}
) 2>/dev/null || true
`);
  assert.deepEqual(
    (await readdir(backups)).filter((f) => f.endsWith(".sql.gz")),
    ["pre-update-20261201-000000.sql.gz"],
  );
});
