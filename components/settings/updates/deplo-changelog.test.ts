import { test } from "node:test";
import assert from "node:assert/strict";
import { openRelease } from "@/lib/updates/release-notes";
import type { Release } from "@/components/settings/updates/deplo-changelog";

const r = (tag: string, over: Partial<Release> = {}): Release => ({
  tag,
  name: tag,
  url: "",
  publishedAt: null,
  body: "",
  prerelease: false,
  dev: false,
  current: false,
  available: false,
  ...over,
});

test("only the release Update installs sits open, else the running one", () => {
  const list = [
    r("v0.9.1", { available: true }),
    r("v0.9.0", { available: true }),
    r("v0.8.4", { current: true }),
  ];
  assert.equal(openRelease(list), 0);
  assert.equal(openRelease(list.slice(1)), 0);
  assert.equal(openRelease([r("v0.9.0"), r("v0.8.4", { current: true })]), 1);
  assert.equal(openRelease([r("v0.9.0"), r("v0.8.4")]), 0);
});
