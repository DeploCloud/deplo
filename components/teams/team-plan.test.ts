import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ReactNode } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import {
  AppServerCard,
  DatabaseServerCard,
} from "@/components/shared/server-move-card";
import { BuildServerPanel } from "@/components/apps/settings/build-server-panel";
import { PreviewServerField } from "@/components/apps/settings/preview-settings-form";
import { DestinationKindPicker } from "@/components/storage/destination-kind-picker";
import { TeamDangerZone } from "@/components/settings/team-danger-zone";
import type { DatabaseDTO } from "@/lib/data/databases/rows";
import { TeamPlanProvider } from "./team-plan";

function under(
  plan: { serverChoice?: boolean; canCreateTeam?: boolean },
  children: ReactNode,
) {
  const props = {
    outsidePlan: [],
    serverChoice: true,
    canCreateTeam: true,
    ...plan,
    children,
  };
  return renderServerView(createElement(TeamPlanProvider, props));
}

const servers = [
  { id: "srv_1", name: "alpha", isDeploHost: true },
  { id: "srv_2", name: "beta", isDeploHost: false },
];
const pickers: [string, ReactNode, RegExp][] = [
  [
    "an App's server",
    createElement(AppServerCard, {
      appId: "prj_1",
      name: "web",
      serverId: "srv_1",
      servers,
      neighbours: [],
    }),
    />Move</,
  ],
  [
    "a database's server",
    createElement(DatabaseServerCard, {
      db: { id: "db_1", name: "main", serverId: "srv_1" } as DatabaseDTO,
      servers,
      disabled: false,
    }),
    />Move</,
  ],
  [
    "the build server",
    createElement(BuildServerPanel, {
      appId: "prj_1",
      serverId: "srv_1",
      serverName: "alpha",
      serverArch: "amd64",
      buildServerId: "srv_2",
      buildFallback: true,
      choices: servers.map((s) => ({
        ...s,
        hostArch: "amd64",
        buildOnly: false,
        buildFallback: true,
      })),
    }),
    /role="combobox"/,
  ],
  [
    "the preview server",
    createElement(PreviewServerField, {
      value: "",
      onChange() {},
      appServerId: "srv_1",
      servers,
    }),
    /id="pv-server"/,
  ],
  [
    "a server's disk for backups",
    createElement(DestinationKindPicker, { kind: "s3", onChange() {} }),
    /role="radio"/,
  ],
];

test("a team whose servers Deplo picks is offered none of them", () => {
  for (const [name, picker, control] of pickers) {
    assert.match(under({}, picker), control, name);
    assert.match(renderServerView(picker), control, `${name}, no plan`);
    assert.doesNotMatch(under({ serverChoice: false }, picker), control, name);
  }
});

test("the build server staff picked is still named, with its fallback switch", () => {
  const html = under({ serverChoice: false }, pickers[2]![1]);
  assert.match(html, /beta/);
  assert.match(html, /role="switch"/);
});

test("the only team: whoever cannot create another is sent to their provider", () => {
  const zone = createElement(TeamDangerZone, {
    teamId: "team_1",
    teamName: "Acme",
    onlyTeam: true,
    canDelete: true,
    canTransfer: false,
    candidates: [],
    viewerTwoFactorEnabled: false,
  });
  assert.match(under({}, zone), /create another team first/);
  const customer = under({ canCreateTeam: false }, zone);
  assert.doesNotMatch(customer, /create another team/);
  assert.match(customer, /Ask your provider to close it/);
});
