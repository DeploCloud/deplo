import { test } from "node:test";
import assert from "node:assert/strict";

import { withBrandName } from "./brand-fill";

test("only the branded strings take the new name, and the rest is shared", () => {
  const shell = { poweredBy: "Powered by {product}", home: "Acme home" };
  const auth = { title: "Sign in to Acme", other: "Password" };
  const messages = { shell, auth, overview: { title: "Overview" } };
  const out = withBrandName(
    messages,
    { "shell.home": "{brand} home", "auth.title": "Sign in to {brand}" },
    "Nimbus",
  );
  assert.equal(out.shell.home, "Nimbus home");
  assert.equal(out.auth.title, "Sign in to Nimbus");
  assert.equal(out.auth.other, "Password");
  assert.equal(out.overview, messages.overview);
  assert.equal(shell.home, "Acme home");
});

test("a path the messages do not have is left alone", () => {
  const messages = { shell: { home: "x" } };
  const out = withBrandName(messages, { "gone.key": "{brand}" }, "N");
  assert.deepEqual(out, messages);
});
