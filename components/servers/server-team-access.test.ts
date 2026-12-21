import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { withIntl } from "@/lib/i18n/render-test-helpers";
import {
  TeamAccessPicker,
  matchesTeamName,
  toggleTeamId,
} from "./server-team-access";

const teams = ["Acme", "Neonflix", "Globex", "Umbrella", "Pixelforge"].map(
  (name, i) => ({ id: `team_${i}`, name }),
);
const ids = (n: number) => teams.slice(0, n).map((team) => team.id);
const stacked = (html: string) =>
  (html.match(/class="[^"]*border-secondary/g) ?? []).length;

function render(allTeams: boolean, teamIds: string[]) {
  return renderToStaticMarkup(
    withIntl(
      createElement(TeamAccessPicker, {
        label: "Who can deploy",
        value: { allTeams, teamIds },
        teams,
        onChange: () => {},
      }),
    ),
  );
}

test("a team toggles in and back out, the rest keep their order", () => {
  assert.deepEqual(toggleTeamId(["team_a"], "team_b"), ["team_a", "team_b"]);
  assert.deepEqual(toggleTeamId(["team_a", "team_b"], "team_a"), ["team_b"]);
});

test("search reads the team name, any case, never the id", () => {
  assert.equal(matchesTeamName("team_a", "ACM", ["Acme"]), 1);
  assert.equal(matchesTeamName("team_a", " flix ", ["Neonflix"]), 1);
  assert.equal(matchesTeamName("team_a", "team", ["Acme"]), 0);
});

test("All teams shows no avatars, specific teams show two and then +N", () => {
  const all = render(true, ids(2));
  assert.match(all, /aria-pressed="true"[^>]*>All teams</);
  assert.equal(stacked(all), 0);

  const two = render(false, ids(2));
  assert.match(
    two,
    /aria-pressed="true"[^>]*aria-haspopup="dialog"|aria-haspopup="dialog"[^>]*aria-pressed="true"/,
  );
  assert.equal(stacked(two), 2);
  assert.ok(!two.includes(">+"));
  assert.ok(!two.includes("Neonflix"), "the list waits in the closed popover");

  const three = render(false, ids(3));
  assert.equal(stacked(three), 3, "two avatars and the +N chip");
  assert.ok(three.includes(">+1<"));

  assert.ok(render(false, ids(5)).includes(">+3<"));
});

test("a picked team that no longer exists is not drawn", () => {
  assert.equal(stacked(render(false, ["team_gone", ...ids(1)])), 1);
});
