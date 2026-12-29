import { test } from "node:test";
import assert from "node:assert/strict";

import {
  composeUpCommandPreview,
  forcedComposeUpArgs,
  parseComposeUpArgs,
  validateComposeUpArgs,
} from "./compose-args";

test("flags are split into argv tokens, whitespace and all", () => {
  assert.deepEqual(parseComposeUpArgs("--pull always"), ["--pull", "always"]);
  assert.deepEqual(
    parseComposeUpArgs("  --wait   --timeout=60 \n --no-deps "),
    ["--wait", "--timeout=60", "--no-deps"],
  );
  for (const empty of [null, undefined, "", "   "])
    assert.deepEqual(parseComposeUpArgs(empty), []);
});

test("ordinary compose flags are accepted", () => {
  for (const ok of [
    "",
    "   ",
    "--force-recreate",
    "--pull always",
    "--scale web=3 --scale worker=2",
    "--timeout=60 --wait --renew-anon-volumes",
    "--exit-code-from=web",
  ])
    assert.equal(validateComposeUpArgs(ok), null, ok);
});

test("the flags that choose the stack are refused", () => {
  for (const denied of [
    "-p other",
    "--project-name=other",
    "-f /tmp/evil.yml",
    "--file /tmp/evil.yml",
    "--env-file /etc/shadow",
    "--project-directory /",
    "--force-recreate -p other",
  ]) {
    const problem = validateComposeUpArgs(denied);
    assert.ok(problem, `${denied} must be refused`);
    assert.match(problem!, /Deplo's to set/);
  }
});

test("only compose up's own flags pass, so a glued -pNAME or -f/path cannot", () => {
  for (const bad of [
    "-pdeplo-victim",
    "-f/data/stacks/other.yml",
    "--wait -pother",
    "-dp other",
    "-t60",
    "--host=tcp://x",
    "-H tcp://x",
    "--context other",
    "-- -p other",
  ]) {
    const problem = validateComposeUpArgs(bad);
    assert.ok(problem, `${bad} must be refused`);
  }
  for (const ok of [
    "-d -V -t 30",
    "--profile tools --wait-timeout=120",
    "--pull=missing --no-deps web",
  ])
    assert.equal(validateComposeUpArgs(ok), null, ok);
});

test("a whole command, pasted in, is refused with a reason", () => {
  const problem = validateComposeUpArgs("compose -p app -f app.yml up -d");
  assert.ok(problem);
  assert.match(problem!, /Extra flags only/);
  assert.match(problem!, /compose/);
});

test("shell syntax and quoting are refused - the command runs without a shell", () => {
  for (const bad of [
    "--pull always; rm -rf /",
    '--label "a b"',
    "--pull $(id)",
    "--x|y",
  ]) {
    const problem = validateComposeUpArgs(bad);
    assert.ok(problem, `${bad} must be refused`);
  }
});

test("the set is bounded", () => {
  assert.match(
    validateComposeUpArgs(new Array(25).fill("--wait").join(" "))!,
    /25 arguments/,
  );
  assert.match(
    validateComposeUpArgs(`--${"x".repeat(200)}`)!,
    /longer than 128/,
  );
});

test("a forced apply drops only what can leave an old container in place", () => {
  for (const [saved, kept, dropped] of [
    ["--wait web", "--wait", "web"],
    ["--scale api=3 --build", "--scale api=3 --build", ""],
    ["--profile jobs --no-recreate web", "--profile jobs", "--no-recreate web"],
    ["--timeout 10 web", "--timeout 10", "web"],
    ["-t 10 web api", "-t 10", "web api"],
    ["--timeout=10 web", "--timeout=10", "web"],
    ["--no-recreate=true", "", "--no-recreate=true"],
    ["--dry-run --wait", "--wait", "--dry-run"],
    ["--pull --no-recreate web", "--pull --no-recreate", "web"],
    [
      "--remove-orphans --remove-orphans=false",
      "--remove-orphans",
      "--remove-orphans=false",
    ],
    ["", "", ""],
  ])
    assert.deepEqual(
      forcedComposeUpArgs(saved),
      { args: parseComposeUpArgs(kept), dropped: parseComposeUpArgs(dropped) },
      saved,
    );
});

test("the preview is the command, not a description of it", () => {
  assert.equal(
    composeUpCommandPreview({ slug: "api", usesEnvFile: false, extra: [] }),
    "docker compose -p deplo-api -f /data/stacks/api.yml up -d --remove-orphans",
  );
  assert.equal(
    composeUpCommandPreview({
      slug: "api",
      usesEnvFile: true,
      extra: ["--wait"],
    }),
    "docker compose -p deplo-api -f /data/stacks/api.yml --env-file /data/stacks/api.env " +
      "up -d --remove-orphans --wait",
  );
  assert.equal(
    composeUpCommandPreview({
      slug: "api",
      usesEnvFile: true,
      extra: ["--pull", "missing"],
    }),
    "docker compose -p deplo-api -f /data/stacks/api.yml --env-file /data/stacks/api.env " +
      "up -d --remove-orphans --pull missing",
  );
});
