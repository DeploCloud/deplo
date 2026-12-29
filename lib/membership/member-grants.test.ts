import { test } from "node:test";
import assert from "node:assert/strict";

import {
  buildGrants,
  groupNodes,
  hasPickableNodes,
  savedGroups,
} from "@/app/(dashboard)/[team]/settings/members/[id]/access-selection";
import type { Capability } from "../types/identity";

const node = (
  kind: "project" | "folder" | "app",
  nodeId: string,
  ...caps: Capability[]
) => ({
  kind,
  nodeId,
  name: nodeId,
  capabilities: caps,
});

const selection = (
  over: Partial<Record<"projectIds" | "folderIds" | "appIds", string[]>> = {},
) => ({
  teamIds: [],
  projectIds: over.projectIds ?? [],
  environmentIds: [],
  folderIds: over.folderIds ?? [],
  appIds: over.appIds ?? [],
});

test("two shares at different levels stay two, through a save", () => {
  const nodes = [
    node("folder", "fld_prod", "view", "manage_env"),
    node("folder", "fld_stg", "view", "manage_env"),
    node("app", "prj_api", "view", "deploy_apps"),
  ];
  const groups = groupNodes(nodes);
  assert.equal(groups.length, 2, "one group per distinct set");

  const out = buildGrants(
    selection({ folderIds: ["fld_prod", "fld_stg"], appIds: ["prj_api"] }),
    groups,
    ["view", "manage_env"],
    false,
  );
  assert.equal(out.length, 2, "and two payload entries, not one flattened set");
  const byCaps = new Map(
    out.map((g) => [[...g.capabilities].sort().join(","), g]),
  );
  assert.deepEqual(byCaps.get("manage_env,view")?.folderIds.sort(), [
    "fld_prod",
    "fld_stg",
  ]);
  assert.deepEqual(byCaps.get("deploy_apps,view")?.appIds, ["prj_api"]);
});

test("a node the admin just ticked carries the set the picker shows", () => {
  const groups = groupNodes([node("folder", "fld_prod", "view", "manage_env")]);
  const out = buildGrants(
    selection({ folderIds: ["fld_prod"], appIds: ["prj_new"] }),
    groups,
    ["view", "manage_env"],
    false,
  );
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].folderIds, ["fld_prod"]);
  assert.deepEqual(out[0].appIds, ["prj_new"]);
});

test("unticking a node drops it, which is how a share is revoked", () => {
  const groups = groupNodes([
    node("folder", "fld_prod", "view", "manage_env"),
    node("app", "prj_api", "view", "manage_env"),
  ]);
  const out = buildGrants(
    selection({ folderIds: ["fld_prod"] }),
    groups,
    ["view", "manage_env"],
    false,
  );
  assert.equal(out.length, 1);
  assert.deepEqual(
    out[0].appIds,
    [],
    "the untickled app is gone from the payload",
  );
});

test("nothing ticked writes nothing, and no group survives it", () => {
  const groups = groupNodes([node("app", "prj_api", "view", "manage_env")]);
  assert.deepEqual(buildGrants(selection(), groups, ["view"], false), []);
});

test("editing the permission list applies it to every node they hold", () => {
  const groups = groupNodes([
    node("folder", "fld_prod", "view", "manage_env"),
    node("app", "prj_api", "view", "deploy_apps"),
  ]);
  const out = buildGrants(
    selection({ folderIds: ["fld_prod"], appIds: ["prj_api"] }),
    groups,
    ["view", "view_logs"],
    true,
  );
  assert.equal(
    out.length,
    1,
    "one set, because the admin just said what it is",
  );
  assert.deepEqual(out[0].capabilities, ["view", "view_logs"]);
});

test("a second save keeps the permissions the first one wrote", () => {
  const groups = groupNodes([node("app", "prj_api", "view", "deploy_apps")]);
  const picked = selection({ appIds: ["prj_api"] });
  const first = buildGrants(picked, groups, ["view", "view_logs"], true);
  const second = buildGrants(
    picked,
    savedGroups(first),
    ["view", "view_logs"],
    false,
  );
  assert.deepEqual(second, first);
});

test("hasPickableNodes is false for an empty team and true once it has a resource", () => {
  const emptyTeam = {
    id: "team_1",
    name: "Acme",
    avatarUrl: null,
    projects: [],
    folders: [],
    looseApps: [],
  };
  assert.equal(hasPickableNodes([]), false);
  assert.equal(hasPickableNodes([emptyTeam]), false);
  assert.equal(
    hasPickableNodes([
      {
        ...emptyTeam,
        looseApps: [{ id: "app_1", name: "Web", slug: "web", logo: null }],
      },
    ]),
    true,
  );
});
