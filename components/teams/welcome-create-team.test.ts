import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { WelcomeCreateTeam } from "./welcome-create-team";

const screen = (
  closing: {
    id: string;
    name: string;
    closesAt: string;
    closureHeld: boolean;
  }[],
) =>
  renderServerView(
    createElement(WelcomeCreateTeam, { userName: "Ada", closing }),
  );

test("an admin whose team is closing can keep it from the welcome page", () => {
  const html = screen([
    {
      id: "team_1",
      name: "Acme",
      closesAt: "2027-01-10T12:00:00.000Z",
      closureHeld: false,
    },
  ]);
  assert.match(html, />Acme</);
  assert.match(html, /Closes [^<]*2027/);
  assert.match(html, />Cancel closure</);
});

test("with nothing closing there is only the form", () => {
  assert.doesNotMatch(screen([]), /Cancel closure/);
});

test("a closure held by a copy says so, with no date", () => {
  const html = screen([
    {
      id: "team_1",
      name: "Acme",
      closesAt: "2027-01-10T12:00:00.000Z",
      closureHeld: true,
    },
  ]);
  assert.doesNotMatch(html, /2027/);
  assert.match(html, /On hold: this Deplo was copied/);
  assert.match(html, /cancel the closure and close it again/);
  assert.match(html, />Cancel closure</);
});
