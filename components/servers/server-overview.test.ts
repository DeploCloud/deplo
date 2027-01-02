import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";

import {
  ServerDetailTabs,
  type ServerSummary,
} from "@/app/(dashboard)/[team]/settings/servers/[id]/server-detail-tabs";
import { renderServerView } from "./server-test-helpers";

const server: ServerSummary = {
  id: "srv_one",
  name: "Main",
  ip: "192.0.2.10",
  host: "main.example",
  status: "online",
  cpuCores: 8,
  memoryMb: 16384,
  diskGb: 200,
  dockerVersion: "28.0",
  allTeams: true,
  deployConcurrency: 2,
  role: "everything",
  buildFallback: false,
  generatedAddressFamily: null,
  preferredAddress: null,
  isDeploHost: false,
  provisioning: false,
  agentVersion: "1.0.0",
  expectedAgentVersion: "1.0.0",
  agentReach: "usable",
  agentUpdate: null,
};

const workload = {
  id: "prj_web",
  kind: "app",
  name: "Storefront",
  logo: null,
  logoTone: null,
  engine: null,
  teamName: "Alpha",
  teamSlug: "alpha",
  teamAvatarUrl: null,
  href: "/alpha/apps/storefront",
  project: null,
  environment: null,
  status: "active",
  cpu: 1.5,
  memUsed: 120 * 1024 * 1024,
  restarts: 0,
  containers: [],
};

function render(query = "", over: Partial<ServerSummary> = {}) {
  return renderServerView(
    createElement(ServerDetailTabs, {
      server: { ...server, ...over },
      teams: [
        { id: "team_a", name: "Alpha" },
        { id: "team_b", name: "Beta" },
      ],
      accessTeamIds: ["team_a"],
      workloads: [workload] as never,
      usage: {
        cpu: 25,
        cores: 8,
        memUsed: 4 * 1024 ** 3,
        memTotal: 16 * 1024 ** 3,
        diskUsed: 50 * 1024 ** 3,
        diskTotal: 200 * 1024 ** 3,
      },
    }),
    query,
  );
}

test("a standard Deplo has a Network tab only for a server with addresses of its own", () => {
  assert.ok(!render().includes(">Network<"));
  assert.ok(render("", { ownAddresses: true }).includes(">Network<"));
});

test("four tabs: Overview, Apps with its count, Network, Settings", () => {
  const html = render("", { hasOrigin: true });
  assert.equal((html.match(/role="tab"/g) ?? []).length, 4);
  assert.ok(html.includes(">Network<"));
  assert.match(html, /Apps<span[^>]*>1<\/span>/);
  assert.ok(!html.includes(">Maintenance<"));
  assert.ok(!html.includes(">Advanced<"));
});

test("Overview shows usage, what runs here and the details, no settings", () => {
  const html = render();
  assert.ok(html.includes("25%"));
  assert.ok(html.includes("of 8 cores"));
  assert.ok(html.includes("Runs here"));
  assert.ok(html.includes("1 app and 0 databases from 1 team"));
  assert.ok(html.includes("Storefront"));
  assert.ok(html.includes("Details"));
  assert.ok(html.includes("Server agent"));
  assert.ok(html.includes("Up to date"));
  assert.ok(html.includes(">Type<"));
  assert.ok(html.includes("Everything"), "the role keeps its one name");
  assert.ok(html.includes("Alpha"), "who can deploy names the one team");
  assert.ok(!html.includes('id="server-name"'));
});

test("a backups-only server has no Network tab, and its link opens Overview", () => {
  const html = render("tab=network", { role: "storage", hasOrigin: true });
  assert.equal((html.match(/role="tab"/g) ?? []).length, 3);
  assert.match(html, /data-state="active"[^>]*>[\s\S]*?Overview<\/button>/);
});

test("an old Access link opens Overview", () => {
  const html = render("tab=access");
  assert.match(html, /data-state="active"[^>]*>[\s\S]*?Overview<\/button>/);
});

test("Settings holds every setting, with no save bar until a change", () => {
  for (const query of ["tab=settings", "tab=advanced"]) {
    const html = render(query, { allTeams: false });
    assert.match(html, /id="server-name"[^>]*value="Main"/);
    assert.match(html, /id="deploy-concurrency"[^>]*value="2"/);
    assert.ok(html.includes("Who can deploy"));
    assert.ok(html.includes("Server type"));
    assert.ok(html.includes("Build for other servers"));
    assert.ok(html.includes("Free domains point at"));
    assert.ok(html.includes("Remove server"));
    assert.ok(!html.includes("unsaved change"));
    assert.match(
      html,
      /<button[^>]*aria-pressed="true"[^>]*>Specific teams<span[^>]*><span[^>]*><span class="ps-2"><span class="flex -space-x-1.5">/,
      "the picked teams sit in an avatar stack, not an inline list",
    );
    assert.ok(!html.includes(">Beta<"));
  }
});

test("no update button while Deplo updates the agent on its own", () => {
  const html = render("", {
    agentVersion: "1.0.0",
    expectedAgentVersion: "1.1.0",
  });
  assert.ok(!html.includes("Update to"));
  assert.ok(!html.includes("Retry now"));
  assert.ok(!html.includes("Up to date"));
});

test("Retry now appears only after a failed attempt, with the state line", () => {
  const html = render("", {
    agentReach: "updatable",
    agentUpdate: {
      running: false,
      failed: true,
      gaveUp: true,
      attempts: 9,
      failure: "unreachable",
      lastError: "connect ECONNREFUSED",
      firstFailedAt: "2026-10-19T10:00:00Z",
      nextRetryAt: null,
    },
  });
  assert.ok(html.includes("Unusable - Update failed (gave up after 24 h)"));
  assert.ok(html.includes("Retry now"));
});
