import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { WelcomeCreateTeam } from "./welcome-create-team";

const screen = (closing: { id: string; name: string; closesAt: string }[]) =>
  renderServerView(
    createElement(WelcomeCreateTeam, { userName: "Ada", closing }),
  );

test("an admin whose team is closing can keep it from the welcome page", () => {
  const html = screen([
    { id: "team_1", name: "Acme", closesAt: "2027-01-10T12:00:00.000Z" },
  ]);
  assert.match(html, />Acme</);
  assert.match(html, /Closes [^<]*2027/);
  assert.match(html, />Cancel closure</);
});

test("with nothing closing there is only the form", () => {
  assert.doesNotMatch(screen([]), /Cancel closure/);
});
