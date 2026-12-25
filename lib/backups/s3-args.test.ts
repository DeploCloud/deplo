import { test } from "node:test";
import assert from "node:assert/strict";

import {
  S3_ARGS_ALLOWED,
  S3_ARGS_MAX_TOKENS,
  parseS3Args,
  s3ArgsIssue,
  validateS3Args,
} from "./s3-args";
import { userError } from "../i18n/user-error";

test("every allowed flag passes with either boolean", () => {
  for (const name of Object.keys(S3_ARGS_ALLOWED)) {
    assert.equal(validateS3Args(`${name}=true`), null, name);
    assert.equal(validateS3Args(`${name}=false`), null, name);
  }
  assert.equal(
    validateS3Args(
      "--s3-sign-accept-encoding=false --s3-force-path-style=true",
    ),
    null,
  );
});

test("empty is fine - the field is optional", () => {
  assert.equal(validateS3Args(""), null);
  assert.equal(validateS3Args("   "), null);
  assert.deepEqual(parseS3Args(null), []);
  assert.deepEqual(parseS3Args("  --a=1   --b=2 "), ["--a=1", "--b=2"]);
});

test("a flag Deplo cannot apply is refused BY NAME, with the list", () => {
  const msg = validateS3Args("--s3-upload-cutoff=200M");
  assert.match(msg ?? "", /doesn't know "--s3-upload-cutoff"/);
  assert.match(msg ?? "", /--s3-sign-accept-encoding/);
  assert.match(
    validateS3Args("--s3-upload-cutoff=200M", "Acme Cloud") ?? "",
    /^Acme Cloud doesn't know/,
  );
});

test("a name every object inherits is no flag Deplo knows", () => {
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"])
    assert.equal(s3ArgsIssue(`${name}=true`)?.id, "unknown", name);
});

test("a flag without a value says what the value should look like", () => {
  assert.match(
    validateS3Args("--s3-force-path-style") ?? "",
    /needs a value, like --s3-force-path-style=true/,
  );
});

test("only true/false, and the message names the flag", () => {
  assert.match(
    validateS3Args("--s3-force-path-style=maybe") ?? "",
    /"--s3-force-path-style" takes true or false, not "maybe"/,
  );
});

test("shell syntax and quoting are refused, not escaped", () => {
  for (const bad of [
    "--s3-force-path-style=true; rm -rf /",
    '"--s3-force-path-style=true"',
    "--s3-force-path-style=$(whoami)",
    "--s3-force-path-style=`id`",
  ]) {
    assert.notEqual(validateS3Args(bad), null, bad);
  }
});

test("too many flags is refused before the allowlist is even consulted", () => {
  const many = Array.from(
    { length: S3_ARGS_MAX_TOKENS + 1 },
    () => "--s3-force-path-style=true",
  ).join(" ");
  assert.match(
    validateS3Args(many) ?? "",
    /is the most a destination can take/,
  );
});

// The panel words these itself: the server's keyed copy must say the same.
test("each keyed refusal says what validateS3Args says", () => {
  for (const raw of [
    Array(S3_ARGS_MAX_TOKENS + 1)
      .fill("--s3-force-path-style=true")
      .join(" "),
    `--${"x".repeat(200)}=true`,
    "--a=$(id)",
    "--s3-force-path-style",
    "--s3-upload-cutoff=200M",
    "--s3-force-path-style=maybe",
  ]) {
    const issue = s3ArgsIssue(raw)!;
    assert.equal(
      userError(`backups.destination.s3Args.${issue.id}`, issue).message,
      validateS3Args(raw),
    );
  }
});
