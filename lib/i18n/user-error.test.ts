import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { runWithLocale } from "./request-locale";
import { userError } from "./user-error";
import { userFacingMessage, errorCode } from "../graphql/mask-error";

describe("userError", () => {
  test("keeps English as its message and the request's language for the person", () => {
    const e = runWithLocale("it", () => userError("locale.unpublished"));
    assert.equal(e.message, "That language isn't available yet");
    assert.equal(e.localized, "Questa lingua non è ancora disponibile");
    assert.equal(userFacingMessage(e), e.localized);
    assert.equal(errorCode(e), "BAD_INPUT");
  });

  test("outside a panel request it speaks English", () => {
    assert.equal(userError("generic").localized, "Something went wrong");
  });
});
