import { test } from "node:test";
import assert from "node:assert/strict";

import * as sdk from "@deplocloud/sdk/manifest";
import { NEVER_GRANTED } from "@deplocloud/sdk/manifest";

import { ALL_CAPABILITIES } from "../types/identity";
import { PROJECT_SCOPED_CAPABILITIES } from "../membership-shared";
import {
  EXTENSION_ACTIONS,
  EXTENSION_ONLY_PERMISSIONS,
  INSTANCE,
  INSTANCE_ACTIONS,
  PARAMETRIZED_PERMISSIONS,
  isExtensionAction,
  isInstanceAction,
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

test("every capability has an action for extensions or is never granted to one", () => {
  const given = new Set<string>(entries.map(([, a]) => a.capability));
  assert.deepEqual(
    ALL_CAPABILITIES.filter(
      (c) => !given.has(c) && !NEVER_GRANTED.includes(c as never),
    ),
    [],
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

// The SDK validates manifests against its own copy of these names, so a drift would let a
// package install with an action Deplo does not map, or refuse one Deplo does.
test("the SDK names exactly the actions and permissions of this catalog", () => {
  assert.deepEqual([...sdk.EXTENSION_ACTIONS], Object.keys(EXTENSION_ACTIONS));
  assert.deepEqual(
    [...sdk.EXTENSION_ONLY_PERMISSIONS],
    [...EXTENSION_ONLY_PERMISSIONS],
  );
  assert.deepEqual(
    [...sdk.PARAMETRIZED_PERMISSIONS],
    [...PARAMETRIZED_PERMISSIONS],
  );
  assert.deepEqual([...sdk.DEPLO_CAPABILITIES], ALL_CAPABILITIES);
});

test("every storage call needs one of the extension-only storage permissions", () => {
  for (const [call, permission] of Object.entries(sdk.STORAGE_CALLS)) {
    assert.ok(
      (EXTENSION_ONLY_PERMISSIONS as readonly string[]).includes(permission),
      call,
    );
    assert.ok(!isExtensionAction(call), call);
  }
});

test("the instance catalog names the same actions as the SDK", () => {
  assert.deepEqual(Object.keys(INSTANCE_ACTIONS), [...sdk.INSTANCE_ACTIONS]);
  for (const name of sdk.INSTANCE_ACTIONS) {
    assert.ok(isInstanceAction(name) && !isExtensionAction(name), name);
    // A badge's instance permission is never a team Capability by another name.
    assert.ok(
      !(ALL_CAPABILITIES as string[]).includes(
        INSTANCE_ACTIONS[name].permission,
      ),
      name,
    );
  }
  assert.ok(!isInstanceAction("servers.manage"));
  assert.ok(!isInstanceAction("toString"));
});

test("only the two App actions carry a Capability", () => {
  const carried = Object.entries(INSTANCE_ACTIONS).flatMap(([name, a]) =>
    "capability" in a ? [[name, a.capability]] : [],
  );
  assert.deepEqual(carried, [
    ["apps.provision_template", "create_apps"],
    ["apps.move_server", "configure_apps"],
  ]);
});
