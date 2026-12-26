import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";

import type { ScopeTreeTeam } from "@/lib/data/tokens/scope-tree";
import type { ScopeSelection } from "./selection";
import { useScopePicker, type ScopePickerState } from "./use-scope-picker";

const app = { id: "prj_1", name: "web", slug: "web", logo: null };
const tree: ScopeTreeTeam[] = [
  {
    id: "team_1",
    name: "Acme",
    avatarUrl: null,
    projects: [
      {
        id: "prc_1",
        name: "Shop",
        color: null,
        environments: [
          { id: "environ_1", name: "prod", isDefault: true, apps: [app] },
        ],
        folders: [],
        apps: [],
      },
    ],
    folders: [],
    looseApps: [],
  },
];

/** What the picker hands back after one act on `selection`. */
function after(
  selection: ScopeSelection,
  act: (picker: ScopePickerState) => void,
): ScopeSelection {
  let next = selection;
  function Probe() {
    act(
      useScopePicker({
        tree,
        selection,
        onChange: (s) => (next = s),
        disabled: false,
        teamPickable: true,
      }),
    );
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return next;
}

const nothing = { teamIds: [], projectIds: [], folderIds: [], appIds: [] };

test("a token's picker never starts offering environments", () => {
  // A token cannot be limited to one: ticking it would save as access to everything.
  const next = after(nothing, (p) => p.toggleApp("prj_1", true, false));
  assert.deepEqual(next.appIds, ["prj_1"]);
  assert.equal(next.environmentIds, undefined);
});

test("a role's picker keeps the environments it has", () => {
  const next = after({ ...nothing, environmentIds: ["environ_1"] }, (p) =>
    p.toggleApp("prj_1", true, false),
  );
  assert.deepEqual(next.environmentIds, ["environ_1"]);
});
