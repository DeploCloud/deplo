import test from "node:test";
import assert from "node:assert/strict";

import { UserError } from "../i18n/user-error";
import { runWithLocale } from "../i18n/request-locale";
import {
  assertPasswordPolicy,
  assertValidUsername,
  passwordPolicyError,
  PasswordError,
} from "./credential-rules";

test("passwordPolicyError: names everything missing, null once it passes", () => {
  assert.equal(passwordPolicyError("Str0ng!pass"), null);
  assert.equal(
    passwordPolicyError("abc")?.message,
    "Choose a password with at least: 8 characters, 1 number, 1 uppercase letter, 1 special character",
  );
  assert.match(
    passwordPolicyError(`Aa1!${"x".repeat(200)}`)!.message,
    /at most 200/,
  );
});

test("assertPasswordPolicy: throws the message the UI shows, verbatim", () => {
  assert.doesNotThrow(() => assertPasswordPolicy("Str0ng!pass"));
  assert.throws(() => assertPasswordPolicy("hunter2"), {
    message:
      "Choose a password with at least: 8 characters, 1 uppercase letter, 1 special character",
  });
});

test("a refusal reads in the panel's language and keeps English as its message", async () => {
  await runWithLocale("it", () =>
    assert.rejects(
      async () => assertPasswordPolicy("abc"),
      (e: unknown) => {
        assert.ok(e instanceof PasswordError && e instanceof UserError);
        assert.equal(e.field, "password");
        assert.equal(
          e.message,
          "Choose a password with at least: 8 characters, 1 number, 1 uppercase letter, 1 special character",
        );
        assert.equal(
          e.localized,
          "Scegli una password con almeno: 8 caratteri, 1 numero, 1 lettera maiuscola, 1 carattere speciale",
        );
        return true;
      },
    ),
  );
  runWithLocale("de", () =>
    assert.throws(() => assertValidUsername("ab"), {
      message: "Username must be at least 3 characters",
      localized: "Der Benutzername muss mindestens 3 Zeichen lang sein",
    }),
  );
});
