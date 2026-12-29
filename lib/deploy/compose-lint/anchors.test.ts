import { test } from "node:test";
import assert from "node:assert/strict";

import {
  composeBuildReachesHost,
  composeHostPrivilegeKeys,
} from "./host-privileges";
import { composeHasHostBindMount } from "./volumes";

const needsHostPrivileges = (yaml: string) =>
  composeHostPrivilegeKeys(yaml).length > 0;

// Every gate fails open on YAML it cannot read, so a shape only the renderer parses is past all of them.
test("no host-escape gate is blind to a value that arrives through an anchor", () => {
  const via = (
    block: string,
    service = "    <<: *anchor\n    image: alpine\n",
  ) => `x-anchor: &anchor\n${block}services:\n  a:\n${service}`;

  assert.equal(
    needsHostPrivileges(via("  privileged: true\n")),
    true,
    "privileged",
  );
  assert.equal(
    needsHostPrivileges(
      `x-anchor: &anchor\n  !!merge <<: {}\n  privileged: true\nservices:\n  a:\n    <<: *anchor\n    image: alpine\n`,
    ),
    true,
    "privileged behind a TAGGED merge key",
  );
  assert.equal(
    needsHostPrivileges(via("  cap_add: [SYS_ADMIN]\n")),
    true,
    "cap_add",
  );
  assert.equal(needsHostPrivileges(via("  pid: host\n")), true, "pid");
  assert.equal(
    composeHasHostBindMount(via('  volumes: ["/:/host"]\n')),
    true,
    "bind mount",
  );
  assert.equal(
    composeBuildReachesHost(
      via("  build: {context: /}\n", "    <<: *anchor\n"),
    ),
    true,
    "build context",
  );
  assert.equal(
    needsHostPrivileges(via("  restart: always\n")),
    false,
    "a clean anchor",
  );
});
