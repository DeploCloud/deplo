import { test } from "node:test";
import assert from "node:assert/strict";

import {
  databaseReach,
  reachHint,
  reachIssue,
  unreachableMessage,
} from "./link";
import { translateError, userError } from "../i18n/user-error";

const app = {
  teamId: "team_a",
  environmentId: "environ_1",
  serverId: "srv_1",
};
const db = {
  ...app,
  serverId: "srv_2",
  exposedPublicly: false,
  exposedPort: null,
};

test("another server is still another server inside one Environment", () => {
  assert.equal(databaseReach(app, db), "other-server");
});

const named = { ...app, name: "web", place: "Shop / Production" };
const store = {
  ...db,
  serverId: "srv_1",
  environmentId: null,
  name: "orders",
  place: null,
};

test("an unreachable database names both places and the one it needs", () => {
  assert.equal(
    reachHint(named, { ...store, environmentId: "environ_1" }),
    null,
  );
  assert.equal(
    reachHint(named, store),
    "orders is outside any environment and web is in Shop / Production. To reach it, orders has to be in Shop / Production, the same environment as web, or have public access turned on.",
  );
  assert.match(
    reachHint(named, { ...store, serverId: "srv_2" })!,
    /the same environment as web, on the same server, or/,
  );
  assert.match(
    reachHint(
      { ...named, environmentId: null, place: null },
      {
        ...store,
        environmentId: "environ_2",
        place: "Shop / Staging",
      },
    )!,
    /has to be outside any environment, like web/,
  );
});

// Deploy logs and the link picker still read reachHint: the keyed refusal must say the same.
test("each keyed reach refusal says what reachHint says", () => {
  for (const [a, d] of [
    [named, store],
    [named, { ...store, serverId: "srv_2" }],
    [
      { ...named, environmentId: null, place: null },
      { ...store, environmentId: "environ_2", place: "Shop / Staging" },
    ],
    [named, { ...store, environmentId: "environ_1", serverId: "srv_2" }],
    [named, { ...store, teamId: "team_b" }],
  ] as const) {
    const issue = reachIssue(a, d)!;
    assert.equal(
      userError("databases.link.unreachable", {
        key: "DATABASE_URL",
        db: d.name,
        hint: (l) => translateError(l, `databases.reach.${issue.id}`, issue),
      }).message,
      unreachableMessage("DATABASE_URL", a, d),
    );
  }
});
