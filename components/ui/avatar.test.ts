import { test } from "node:test";
import assert from "node:assert/strict";

import { loadsHere } from "./avatar";

test("an avatar the page's CSP would block is never asked for", () => {
  assert.ok(loadsHere("https://avatars.githubusercontent.com/u/1"));
  assert.ok(loadsHere("/api/avatar/initials/default/ada"));
  assert.ok(loadsHere("data:image/png;base64,AA"));
  assert.ok(!loadsHere("https://git.acme.com/avatars/1"));
  assert.ok(!loadsHere("https://avatars.githubusercontent.com.evil.test/1"));
});
