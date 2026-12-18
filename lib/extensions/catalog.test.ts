import { test } from "node:test";
import assert from "node:assert/strict";

import { ALL_CAPABILITIES } from "../types/identity";
import { PROJECT_SCOPED_CAPABILITIES } from "../membership-shared";
import {
  EXTENSION_ACTIONS,
  INSTANCE,
  NEVER_GRANTED,
  isExtensionAction,
} from "./catalog";

const entries = Object.entries(EXTENSION_ACTIONS);

test("every action carries a capability Deplo has, or the instance power", () => {
  for (const [name, a] of entries)
    assert.ok(
      a.capability === INSTANCE || ALL_CAPABILITIES.includes(a.capability),
      `${name}: ${a.capability}`,
    );
  for (const c of NEVER_GRANTED) assert.ok(ALL_CAPABILITIES.includes(c), c);
});

test("no action carries a capability never granted to an extension", () => {
  for (const [name, a] of entries)
    assert.ok(
      !NEVER_GRANTED.includes(a.capability as never),
      `${name} carries ${a.capability}`,
    );
});

test("only the instance power reaches the instance", () => {
  for (const [name, a] of entries)
    assert.equal(
      a.reach === "instance",
      a.capability === INSTANCE,
      `${name}: ${a.reach}`,
    );
});

test("an action reaches one resource exactly when a limited role keeps its capability", () => {
  // Deplo already refuses these reads to a limited role (requireTeamWide), so they reach the team.
  const teamViews = [
    "databases.list",
    "databases.read",
    "team.read",
    "members.read",
    "servers.read",
  ];
  for (const [name, a] of entries) {
    if (a.capability === INSTANCE) continue;
    const scoped =
      PROJECT_SCOPED_CAPABILITIES.includes(a.capability) &&
      !teamViews.includes(name);
    assert.equal(a.reach === "resource", scoped, `${name}: ${a.reach}`);
  }
});

test("a name outside the catalog is not an action", () => {
  assert.ok(isExtensionAction("apps.restart"));
  assert.ok(!isExtensionAction("apps.nuke"));
  assert.ok(!isExtensionAction("toString"));
  assert.ok(!isExtensionAction("storage.write"));
});
