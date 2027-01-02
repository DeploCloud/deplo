import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { TooltipProvider } from "@/components/ui/tooltip";
import { LOCALES, type Locale } from "@/lib/i18n/locales";
import { withIntl } from "@/lib/i18n/render-test-helpers";
import type { TeamQuota } from "@/lib/data/quotas/quota";
import type { TeamResourcesDTO } from "@/lib/data/quotas/resources";
import type { TeamNetworkView } from "./team-network-card";
import { ResourcesPanel } from "./resources-panel";

const MB = 1024 * 1024;
const PLAN: TeamQuota = {
  cpuMillis: 2000,
  memoryMb: 2048,
  pids: 512,
  diskGb: 20,
  bandwidthMbit: 100,
  maxApps: 3,
  maxDatabases: null,
  backupGb: 10,
  upgradeUrl: "https://billing.example.com/up",
};
const usage = {
  cpuMillis: 400,
  memoryBytes: 512 * MB,
  diskBytes: 3 * 1024 * MB,
  trafficInBytes: 10 * MB,
  trafficOutBytes: 90 * MB,
  sampledAt: "2026-12-25T10:00:00.000Z",
};
const r = (over: Partial<TeamResourcesDTO> = {}): TeamResourcesDTO => ({
  quota: PLAN,
  usage,
  appCount: 2,
  databaseCount: 1,
  workloads: [
    {
      id: "prj_1",
      kind: "app",
      name: "web",
      slug: "web",
      priority: "high",
      memoryMaxMb: 512,
      memoryLowMb: null,
      memoryBytes: 300 * MB,
      cpuMillis: 100,
    },
  ],
  ...over,
});

const html = (
  resources: TeamResourcesDTO,
  locale: Locale = "en",
  network: TeamNetworkView | null = null,
) =>
  renderToStaticMarkup(
    withIntl(
      createElement(
        PathnameContext.Provider,
        { value: "/acme/settings/resources" },
        createElement(
          AppRouterContext.Provider,
          { value: {} as AppRouterInstance },
          createElement(
            TooltipProvider,
            null,
            createElement(ResourcesPanel, {
              resources,
              canApps: true,
              network,
            }),
          ),
        ),
      ),
      locale,
    ),
  );

test("the Resources page shows plan, usage and the upgrade button when upgradeUrl is set", () => {
  const out = html(r());
  assert.match(out, /0\.4 of 2 cores/);
  assert.match(out, /512 MiB of 2 GiB/);
  assert.match(out, /3 GiB of 20 GiB/);
  assert.match(out, /2 of 3/);
  assert.match(out, /100 Mbit\/s in your plan/);
  assert.match(
    out,
    /href="https:\/\/billing\.example\.com\/up"[^>]*target="_blank"/,
  );
  assert.match(out, /Upgrade plan/);
  assert.doesNotMatch(
    html(r({ quota: { ...PLAN, upgradeUrl: null } })),
    /Upgrade plan/,
  );
});

test("before the first sample the plan shows with no data yet and no usage bar", () => {
  const out = html(
    r({ usage: null, quota: { ...PLAN, maxApps: null, backupGb: null } }),
  );
  assert.match(out, /No data yet, up to 20 GiB/);
  assert.match(out, /Traffic this month[\s\S]*No data yet/);
  assert.doesNotMatch(out, /role="progressbar"/);
  assert.doesNotMatch(out, /Backup space/);
});

test("a team with addresses and no limit sees its addresses alone", () => {
  const out = html(r({ quota: null }), "en", {
    hasOrigin: true,
    subnets: [],
    smtpOpen: false,
    addresses: [],
  });
  assert.match(out, /Your addresses/);
  assert.doesNotMatch(out, /role="progressbar"|Memory now|plan/i);
});

test("nothing on the page speaks of a plan but what a plan sold", () => {
  const limits = {
    ...PLAN,
    pids: null,
    bandwidthMbit: null,
    backupGb: null,
    upgradeUrl: null,
  };
  assert.doesNotMatch(html(r({ quota: limits })), /plan|Priority/i);
});

test("usage past a sold value draws a red bar, and nothing says it is enforced", () => {
  const out = html(r({ appCount: 4 }));
  assert.match(out, /aria-label="Apps"><div class="[^"]*bg-destructive"/);
  assert.doesNotMatch(out, /paused|stopped|no limit/i);
});

test("a workload with no figure now shows a dash", () => {
  const out = html(
    r({ workloads: [{ ...r().workloads[0], memoryBytes: null }] }),
  );
  assert.match(out, />-</);
});

test("every language renders the page", () => {
  for (const l of LOCALES) assert.ok(html(r(), l));
});

test("the team sees its own addresses, or why its Apps share the server's", () => {
  const held = html(r(), "en", {
    hasOrigin: true,
    subnets: [],
    smtpOpen: true,
    addresses: [
      {
        address: "203.0.113.20",
        serverName: "eu-1",
        appName: null,
        assignmentId: null,
      },
      {
        address: "2001:db8::20",
        serverName: "eu-1",
        appName: "shop",
        assignmentId: null,
      },
    ],
  });
  assert.match(held, /Your addresses/);
  assert.match(held, /203\.0\.113\.20[\s\S]*on eu-1/);
  assert.match(held, /2001:db8::20[\s\S]*on eu-1, for shop/);
  assert.match(held, /port 25\)[\s\S]*>Open</);
  const none = { addresses: [], subnets: [], smtpOpen: false };
  const shared = html(r(), "en", { ...none, hasOrigin: true });
  assert.match(shared, /shared address/);
  assert.match(shared, /port 25\)[\s\S]*>Closed</);
  assert.doesNotMatch(
    html(r(), "en", { ...none, hasOrigin: false }),
    /port 25/,
    "a standard Deplo keeps its card as it was",
  );
  assert.doesNotMatch(html(r()), /Your addresses/);
});
