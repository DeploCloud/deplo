import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";

import { renderServerView } from "@/components/servers/server-test-helpers";
import { StatusBadge } from "./lifecycle-actions";

const badge = (closureHeld: boolean) =>
  renderServerView(
    createElement(StatusBadge, {
      state: {
        suspendedAt: "2026-12-01T12:00:00.000Z",
        suspendedReason: null,
        closesAt: "2027-01-10T12:00:00.000Z",
        closureHeld,
        pendingStops: [],
      },
    }),
  );

test("a closure held by a copy shows no date", () => {
  assert.match(badge(false), /Closes [^<]*2027/);
  assert.doesNotMatch(badge(true), /2027/);
  assert.match(badge(true), /On hold: this Deplo was copied/);
});
