import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

import en from "../../i18n/messages/en/errors/move.json";
import { localizeErrorText } from "../../i18n/error-match";

// The old Deplo sends its refusals in English, so the panel finds their message by these very words.
test("every move.run message still says what the code writes", () => {
  const source = ["lib/data/deplo-move", "lib/deplo-move"]
    .flatMap((dir) =>
      readdirSync(dir)
        .filter((f) => f.endsWith(".ts") && !f.includes("test"))
        .map((f) => readFileSync(`${dir}/${f}`, "utf8")),
    )
    .join("\n");
  for (const [key, text] of Object.entries(en.run)) {
    if (text.includes("plural,")) continue;
    for (const part of text
      .replaceAll("{brand}", "Deplo")
      .replace(/Update (the old|this) Deplo first/, "Update {which} first")
      .split(/\{\w+\}/))
      assert.ok(
        source.includes(part) || source.includes(part.replaceAll('"', '\\"')),
        `${key}: ${part}`,
      );
  }
});

test("what a move left behind is counted in the reader's language", () => {
  for (const text of [
    "1 app or database could not be copied: see why below, then try again.",
    "3 apps or databases could not be copied: see why below, then try again.",
    "Finished without the old Deplo: 1 app or database was left out.",
    "Finished without the old Deplo: 2 apps or databases were left out.",
  ])
    assert.notEqual(localizeErrorText("it", text), text);
});
