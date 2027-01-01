import { test } from "node:test";
import assert from "node:assert/strict";

import { bindNote, bindsCopyFreely } from "./copy-notes";

const bind = (stackRelative: boolean) => ({
  sourcePath: "/srv/x",
  targetPath: "/srv/x",
  mountPath: "/data",
  stackRelative,
});

test("a bind beside the stack says it needs an instance admin unless it copies freely", () => {
  const binds = [bind(true)];
  assert.equal(bindsCopyFreely(binds, true), true);
  assert.equal(bindsCopyFreely(binds, false), false);
  assert.doesNotMatch(bindNote(bind(true), false, true), /instance admin/);
  assert.match(bindNote(bind(true), false, false), /takes an instance admin/);
});

test("a host path always needs the grant, and so do the stack binds beside it", () => {
  assert.equal(bindsCopyFreely([bind(true), bind(false)], true), false);
  assert.match(bindNote(bind(false), false, false), /a folder of the server/);
});

test("a bind already in place has nothing to copy", () => {
  assert.match(bindNote(bind(true), true, false), /nothing to copy/);
});
