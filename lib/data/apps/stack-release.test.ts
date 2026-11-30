import { test } from "node:test";
import assert from "node:assert/strict";

import {
  builtStackImages,
  checkoutVersion,
  stackReleaseTag,
} from "./stack-release";

const STACK = `services:
  web:
    build: { context: /data/stacks/shop.src/web }
    image: deplo/shop-web:abc123
  worker:
    build: { context: /data/stacks/shop.src/worker }
    image: deplo/shop-worker:abc123
  cache:
    image: redis:7-alpine
`;

test("a stack's release is the images Deplo built for it, and the tag they share", () => {
  assert.deepEqual(builtStackImages(STACK), [
    "deplo/shop-web:abc123",
    "deplo/shop-worker:abc123",
  ]);
  assert.equal(stackReleaseTag(STACK), "abc123");
  assert.equal(
    stackReleaseTag("services:\n  cache:\n    image: redis:7\n"),
    null,
  );
  assert.equal(
    stackReleaseTag(STACK.replace("shop-worker:abc123", "shop-worker:def456")),
    null,
    "two releases mixed are no release to carry",
  );
});

test("a checkout is its commit, or the archive that was uploaded", () => {
  const repo = {
    provider: "github",
    url: "u",
    repo: "a/b",
    branch: "main",
  } as never;
  const upload = { id: "upl_1" } as never;
  assert.equal(checkoutVersion({ repo, upload: null }, "abc"), "git:abc");
  assert.equal(checkoutVersion({ repo, upload: null }, ""), null);
  assert.equal(checkoutVersion({ repo: null, upload }, ""), "upload:upl_1");
  assert.equal(checkoutVersion({ repo: null, upload: null }, "abc"), null);
});
