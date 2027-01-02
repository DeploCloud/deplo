import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { TeamPlanProvider } from "@/components/teams/team-plan";
import { useTeamGoesText } from "./team-goes";

function Probe({ many }: { many: boolean }) {
  return useTeamGoesText()(many);
}

const say = (hasOrigin: boolean, many = false) =>
  renderServerView(
    createElement(TeamPlanProvider, {
      outsidePlan: [],
      canCreateTeam: true,
      serverChoice: true,
      hasOrigin,
      children: createElement(Probe, { many }),
    } as Parameters<typeof TeamPlanProvider>[0]),
  );

test("the last App's warning names the databases and backups, and with Origin the accounts", () => {
  for (const many of [false, true]) {
    assert.match(say(false, many), /databases and backups included/);
    assert.doesNotMatch(say(false, many), /account/);
    assert.match(
      say(true, many),
      /databases and backups included, and members with no other team lose their account/,
    );
  }
  assert.match(say(false), /last App/);
  assert.match(say(false, true), /No App is left/);
});
