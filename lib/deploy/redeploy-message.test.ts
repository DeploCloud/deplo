import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { createTranslator } from "next-intl";

import { messagesFor } from "../i18n/catalog";
import { deploymentTitle, withRedeployMessages } from "./redeploy-message";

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

describe("deploymentTitle", () => {
  const title = (locale: "en" | "it", commitMessage: string, commitSha = "") =>
    deploymentTitle(
      createTranslator({
        locale,
        messages: messagesFor(locale),
        namespace: "deployments.titles",
      }) as never,
      { commitMessage, commitSha },
    );

  test("every title of Deplo's own is its English message, translated elsewhere", () => {
    const own = Object.values(messagesFor("en").deployments.titles).map((m) =>
      m.replace("{version}", "2.1.0").replace("{number}", "7"),
    );
    for (const m of own) assert.equal(title("en", m), m);
    assert.equal(title("it", "Initial deployment"), "Primo deploy");
    assert.equal(title("it", "Update to 2.1.0"), "Aggiornamento a 2.1.0");
  });

  test("a commit's message is never translated", () => {
    assert.equal(title("it", "Update to 2.1.0", "abc"), "Update to 2.1.0");
    assert.equal(title("it", "fix: rebuild"), "fix: rebuild");
    assert.equal(title("it", "constructor"), "constructor");
  });
});
