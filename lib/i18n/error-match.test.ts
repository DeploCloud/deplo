import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { keyErrorText, localizeErrorText } from "./error-match";
import { LOCALES } from "./locales";
import { translateError, userError } from "./user-error";

describe("error-match", () => {
  test("a recorded error reads in each language, the one it quotes too", () => {
    const notUp = { part: "web" };
    const english = userError("apps.store.oldNotUp", {
      error: userError("apps.store.notUp", notUp).message,
    }).message;
    for (const locale of LOCALES)
      assert.equal(
        localizeErrorText(locale, english),
        translateError(locale, "apps.store.oldNotUp", {
          error: translateError(locale, "apps.store.notUp", notUp),
        }),
      );
  });

  test("two errors on two lines are translated each on its own", () => {
    const text = [
      userError("apps.store.noAnswer").message,
      userError("apps.store.oldNotUp", { error: "exit 1" }).message,
    ].join("\n");
    assert.equal(
      localizeErrorText("it", text),
      [
        translateError("it", "apps.store.noAnswer"),
        translateError("it", "apps.store.oldNotUp", { error: "exit 1" }),
      ].join("\n"),
    );
  });

  test("a skipped night reads in the viewer's language, its work and its month too", () => {
    const english = userError("instance.autoUpdates.skippedOn", {
      error: userError("instance.busy.backup").message,
      product: "Deplo",
      day: "6",
      month: "Nov",
      time: "02:00",
    }).message;
    assert.equal(
      english,
      "A backup was running. Deplo tries again on 6 Nov at 02:00.",
    );
    assert.equal(
      localizeErrorText("es", english),
      "Había una copia de seguridad en curso. Deplo lo intenta de nuevo el 6 nov a las 02:00.",
    );
  });

  test("what a program wrote stays as it is", () => {
    const raw = 'ERROR: relation "users" does not exist\nexit 1';
    assert.equal(localizeErrorText("it", raw), raw);
    assert.equal(keyErrorText(raw), null);
  });
});
