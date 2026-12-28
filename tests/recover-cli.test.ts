import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { hiddenEcho } from "../scripts/recover";

const build = spawnSync(process.execPath, ["scripts/build-recover.mjs"], {
  encoding: "utf8",
});

function runOutsideTheRepo(env: Record<string, string>, args = ["help"]) {
  const dir = mkdtempSync(join(tmpdir(), "deplo-recover-"));
  const bundle = join(dir, "recover.js");
  copyFileSync("dist/recover.js", bundle);
  return spawnSync(process.execPath, [bundle, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "",
      NODE_ENV: process.env.NODE_ENV,
      DEPLO_DATABASE_URL: "postgres://u:p@127.0.0.1:5432/d",
      ...env,
    },
  });
}

test("the bundle builds", () => {
  assert.equal(build.status, 0, build.stderr);
});

test("it runs with no repo, no node_modules and no bun", () => {
  const res = runOutsideTheRepo({ DEPLO_RECOVER_CMD: "deplo recover" });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /deplo recover owner <username>/);
  assert.match(res.stdout, /deplo recover panel-address/);
});

test("a checkout still names `bun run recover`", () => {
  const res = runOutsideTheRepo({});
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /bun run recover owner <username>/);
});

test("a mistyped server address is refused before anything is written", () => {
  for (const typed of ["bad address", "10.0.0.400", "http://a.io"]) {
    const res = runOutsideTheRepo({}, ["server-address", "web", typed]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, new RegExp(`"${typed}" is not an address`));
  }
});

test("the password prompt survives the first keypress", () => {
  const label = "  New password for @ada: ";
  assert.equal(hiddenEcho(label, `${label}hunter2`), label);
  assert.equal(hiddenEcho(label, "hunter2"), "");
});
