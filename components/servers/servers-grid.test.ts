import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import type * as React from "react";

import { ServerHealthProvider } from "@/app/(dashboard)/[team]/settings/servers/server-health-provider";
import type { ServerCardData } from "@/app/(dashboard)/[team]/settings/servers/server-card";
import { ServersGrid } from "@/app/(dashboard)/[team]/settings/servers/servers-grid";
import { renderServerView } from "./server-test-helpers";

const server = (
  id: string,
  over: Partial<ServerCardData> = {},
): ServerCardData => ({
  id,
  name: id,
  ip: "203.0.113.10",
  usage: null,
  apps: 0,
  search: id,
  use: "everything",
  teams: [],
  isDeploHost: false,
  accessLabel: "All teams",
  agentVersion: "0.5.3",
  expected: "0.5.3",
  reach: "usable",
  health: {
    status: "online",
    checkedAt: null,
    message: null,
    traefikEnabled: true,
    lastReachedAt: null,
  },
  advice: "",
  uninstallPending: false,
  uninstallError: null,
  ...over,
});

const FREE = server("server-a");

const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const withHealth = (child: React.ReactNode) =>
  text(
    renderServerView(
      createElement(
        // Its children arrive as the third argument, which the props type cannot see.
        ServerHealthProvider as unknown as React.FC<{ seed: object }>,
        { seed: {} },
        child,
      ),
    ),
  );

const grid = (props: { servers: ServerCardData[] }) =>
  withHealth(createElement(ServersGrid, { ...props, view: "grid" }));

test("a server card shows no CPU, memory or disk", () => {
  const html = grid({ servers: [FREE] });
  assert.doesNotMatch(html, /CPU|Memory|Disk/);
});

test("a problem badge comes before the rest, so it is never the one folded into +N", () => {
  const old = server("server-a", { agentVersion: "0.5.2", expected: "0.5.3" });
  const html = grid({ servers: [old] });
  assert.ok(
    html.indexOf("agent v0.5.2") < html.indexOf("All teams"),
    "the outdated agent leads the row",
  );
});

test("the line under the badges shows the worst note, else when the server was last checked", () => {
  const quiet = grid({ servers: [FREE] });
  assert.match(quiet, /Not checked yet/);
  const waiting = server("server-a", {
    uninstallPending: true,
    uninstallError: "the server did not answer",
  });
  const html = grid({ servers: [waiting] });
  assert.match(
    html,
    /Deplo could not remove its agent: the server did not answer/,
  );
});
