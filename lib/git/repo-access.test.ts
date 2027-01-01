import { test } from "node:test";
import assert from "node:assert/strict";
import { GithubLimitedError, installBucket } from "../github/limit";
import { isRefusal } from "./repo-access";

test("only an explicit refusal blocks a deploy - everything else fails open", () => {
  assert.equal(isRefusal(new Error("GitHub repo check failed (404)")), true);
  assert.equal(isRefusal(new Error("GitHub repo check failed (403)")), true);
  assert.equal(isRefusal(new Error("GitHub repo check failed (401)")), true);
  assert.equal(
    isRefusal(new Error("GitLab request failed (403): insufficient scope")),
    true,
  );
  assert.equal(
    isRefusal(new Error("Gitea request failed (404): not found")),
    true,
  );

  assert.equal(isRefusal(new Error("GitHub repo check failed (429)")), false);
  assert.equal(isRefusal(new Error("GitHub repo check failed (500)")), false);
  assert.equal(isRefusal(new Error("GitHub repo check failed (502)")), false);
  assert.equal(
    isRefusal(new Error("Could not get a GitHub installation token (500)")),
    false,
  );
  assert.equal(isRefusal(new Error("GitHub installation not found")), false);
  assert.equal(isRefusal(new Error("fetch failed")), false);
  assert.equal(isRefusal(new DOMException("timed out", "TimeoutError")), false);
  assert.equal(isRefusal(undefined), false);
  assert.equal(isRefusal(null), false);
  // A used-up budget skips the check: the clone is not metered by it.
  const limited = new GithubLimitedError(
    new Date(Date.now() + 60_000).toISOString(),
    installBucket("i"),
  );
  assert.equal(isRefusal(limited), false);
});
