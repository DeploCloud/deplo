import { test } from "node:test";
import assert from "node:assert/strict";
import type { Release } from "@/components/settings/updates/deplo-changelog";
import { highlights } from "@/components/settings/updates/whats-new";

const release = (body: string, over: Partial<Release> = {}): Release => ({
  tag: "v1.0.0",
  name: "v1.0.0",
  url: "",
  publishedAt: null,
  body,
  prerelease: false,
  dev: false,
  current: false,
  available: false,
  ...over,
});
const notes = (...lines: string[]) =>
  [
    "## [v1.0.0](https://github.com/x/y/compare/a...b) (2026-12-28)",
    "",
    "### ✨ Highlights",
    "",
    ...lines,
  ].join("\n");

test("a candidate shows what it adds, not what the whole version brings", () => {
  const body = notes(
    "* **Eighth release candidate of 1.0:** for canary instances",
    "* **New in rc.8, security fixes:** update as soon as you can",
    "* **New in rc.8, a repository's address** no longer shows its credentials",
  );
  assert.deepEqual(highlights([release(body)]), [
    { lead: "Security fixes.", rest: "Update as soon as you can" },
    {
      lead: "A repository's address",
      rest: "no longer shows its credentials",
    },
  ]);
});

test("without highlights the first changes stand in, in plain words", () => {
  const sha = "([abc1234](https://github.com/x/y/commit/abc1234))";
  const body = notes(
    `* **store:** open the \`App Store\` ${sha}`,
    `* **ui:** second ${sha}`,
    `* **ui:** third ${sha}`,
    `* **ui:** fourth ${sha}`,
  );
  assert.deepEqual(
    highlights([release(body)]).map((h) => h.lead),
    ["Open the App Store", "Second", "Third"],
  );
});

test("commits are read by their subject, and the release fills what they leave", () => {
  const dev = (name: string, body = "") => release(body, { name, dev: true });
  const list = [
    dev("feat(ui)!: redraw the page", "It was old."),
    release(notes("* **Alerts:** in a click", "* **Two**", "* **Three**")),
  ];
  assert.deepEqual(highlights(list), [
    { lead: "Redraw the page.", rest: "It was old." },
    { lead: "Alerts.", rest: "In a click" },
    { lead: "Two", rest: "" },
  ]);
  assert.deepEqual(highlights([release("free text")]), []);
  assert.deepEqual(highlights([]), []);
});
