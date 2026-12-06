import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { withRedeployMessages } from "./redeploy-message";

describe("withRedeployMessages", () => {
  const row = (id: string, commitSha: string, commitMessage: string) => ({
    id,
    appId: "prj_a",
    commitSha,
    commitMessage,
  });

  test("a redeploy takes the message of an earlier build of its commit", () => {
    const [redeploy, original] = withRedeployMessages([
      row("d2", "abc", "Redeploy of latest commit"),
      row("d1", "abc", "fix(hero): tighten the title"),
    ]);
    assert.equal(redeploy.commitMessage, "fix(hero): tighten the title");
    assert.equal(redeploy.redeploy, true);
    assert.equal(original.redeploy, undefined);
  });

  test("a redeploy with no earlier build in view keeps its label", () => {
    const [only] = withRedeployMessages([
      row("d2", "abc", "Redeploy of latest commit"),
    ]);
    assert.equal(only.commitMessage, "Redeploy of latest commit");
    assert.equal(only.redeploy, undefined);
  });

  test("another app's build of the same commit is not borrowed", () => {
    const [redeploy] = withRedeployMessages([
      row("d2", "abc", "Redeploy of latest commit"),
      { ...row("d1", "abc", "feat: other app"), appId: "prj_b" },
    ]);
    assert.equal(redeploy.commitMessage, "Redeploy of latest commit");
  });
});
