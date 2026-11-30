import { test } from "node:test";
import assert from "node:assert/strict";
import { scopesWithInventory } from "./scopes";

test("an instance with nothing live does not ask for the leftover scopes", () => {
  const all = [
    "build_cache",
    "leftover_app_files",
    "leftover_networks",
  ] as const;
  assert.deepEqual(scopesWithInventory(all, [], []), ["build_cache"]);
  assert.deepEqual(scopesWithInventory(all, [], ["deplo-env-x"]), [
    "build_cache",
    "leftover_networks",
  ]);
  assert.deepEqual(scopesWithInventory(all, ["web"], []), [...all]);
});
