import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentProps } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { TeamPlanProvider } from "@/components/teams/team-plan";
import type { InstanceTeamDTO } from "@/lib/data/team-lifecycle/list";
import { quotaFields } from "./quota-dialog";
import { TeamsPanel } from "./teams-panel";

const team = {
  id: "team_a",
  name: "Acme",
  slug: "acme",
  avatarUrl: null,
  ownerUserId: null,
  memberCount: 1,
  appCount: 2,
  databaseCount: 0,
  suspendedAt: null,
  suspendedReason: null,
  suspendedPayUrl: null,
  closesAt: null,
  closureHeld: false,
  deleteWhenEmpty: false,
  smtpOpen: false,
  ceiling: null,
  quota: null,
  pendingStops: [],
} satisfies InstanceTeamDTO;

const html = (hasOrigin: boolean) => {
  const plan = {
    outsidePlan: [],
    canCreateTeam: true,
    serverChoice: true,
    hasOrigin,
  } as unknown as ComponentProps<typeof TeamPlanProvider>;
  const panel = createElement(TeamsPanel, {
    teams: [team],
    graceDays: 7,
    hasOrigin,
  });
  return renderServerView(createElement(TeamPlanProvider, plan, panel));
};

test("a standard Deplo speaks of limits, one with Origin of plans", () => {
  const standard = html(false);
  assert.match(standard, />Limits</);
  assert.match(standard, />No limit</);
  assert.match(standard, /grace/i);
  assert.doesNotMatch(standard, /plan|vCPU/i);
  const origin = html(true);
  assert.match(origin, />Resources</);
  assert.match(origin, />No plan</);
  assert.doesNotMatch(origin, /grace|vCPU/i, "in the extension's settings");
});

test("a standard Deplo limits CPU, memory, disk, Apps and databases alone", () => {
  assert.deepEqual(
    quotaFields(false).map(([k]) => k),
    ["cpuMillis", "memoryMb", "diskGb", "maxApps", "maxDatabases"],
  );
  assert.equal(quotaFields(true).length, 8);
});
