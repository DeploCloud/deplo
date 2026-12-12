import { test } from "node:test";
import assert from "node:assert/strict";

import { pickTwoFactorCookie } from "./session-constants";

const jar = (c: Record<string, string>) => (name: string) => c[name];

test("only the cookie Better Auth verifies counts, never a look-alike name", () => {
  const cookies = jar({
    "a.two_factor": "fake",
    "__Secure-deplo.two_factor": "real",
  });
  assert.equal(pickTwoFactorCookie(cookies, true, true), "real");
  assert.equal(
    pickTwoFactorCookie(jar({ "a.two_factor": "fake" }), true, true),
    null,
  );
});

test("over https a plain twin is ignored; over http it stands in, as authRequestHeaders does", () => {
  const plain = jar({ "deplo.two_factor": "p" });
  assert.equal(pickTwoFactorCookie(plain, true, true), null);
  assert.equal(pickTwoFactorCookie(plain, true, false), "p");
  assert.equal(pickTwoFactorCookie(plain, false, false), "p");
  const both = jar({
    "deplo.two_factor": "p",
    "__Secure-deplo.two_factor": "s",
  });
  assert.equal(pickTwoFactorCookie(both, false, false), "p");
});
