import { test } from "node:test";
import assert from "node:assert/strict";

import { GraphQLError } from "graphql";

import { GithubLimitedError, installBucket } from "../github/limit";
import { maskError } from "./mask-error";

test("GitHub's limit reaches the client with when to try again", () => {
  const until = new Date(Date.now() + 120_000).toISOString();
  const wrapped = new GraphQLError("x", {
    originalError: new GithubLimitedError(until, installBucket("i")),
  });
  const masked = maskError(wrapped);
  assert.match(
    masked.message,
    /GitHub App is used up\. It resets in 2 minutes/,
  );
  assert.deepEqual(masked.extensions, {
    code: "GITHUB_LIMITED",
    retryAt: until,
  });
});
