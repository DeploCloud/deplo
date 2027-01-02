import { test } from "node:test";
import assert from "node:assert/strict";

import { PlatformIcon } from "@/components/brand/platform-icon";

import { segmentLabelKey, sidebarMenuFor } from "./nav-config/active-route";
import { appNav, appSettingsNav, type AppNavFlags } from "./nav-config/app-nav";
import { databaseNav, databaseSettingsNav } from "./nav-config/database-nav";
import { NAV, SERVER_LOAD_NAV } from "./nav-config/main-nav";
import { canSee } from "./nav-config/nav-item";
import {
  ORIGIN_NAV,
  RESOURCES_NAV,
  SETTINGS_NAV,
} from "./nav-config/settings-nav";

const FLAGS: AppNavFlags = {
  extensions: [],
  pathname: "/apps/blog",
  canManageEnv: true,
  canBackup: true,
  running: true,
  isGithubApp: true,
  previewsEnabled: true,
  cronsEnabled: true,
  consoleEnabled: true,
  storeManaged: false,
};

const flags = (over: Partial<AppNavFlags> = {}): AppNavFlags => ({
  ...FLAGS,
  ...over,
});

const labels = (f: AppNavFlags) =>
  appNav("blog", f).flatMap((s) => s.items.map((i) => i.label));

const settingsItem = (isGithubApp: boolean) =>
  appSettingsNav("blog", isGithubApp)
    .flatMap((s) => s.items)
    .find((i) => i.label === "pullRequests");

test("the app menu offers Pull requests only when previews are actually on", () => {
  assert.ok(labels(flags()).includes("pullRequests"));

  assert.ok(
    !labels(flags({ previewsEnabled: false })).includes("pullRequests"),
  );

  assert.ok(!labels(flags({ isGithubApp: false })).includes("pullRequests"));
  assert.ok(
    !labels(flags({ isGithubApp: false, previewsEnabled: true })).includes(
      "pullRequests",
    ),
  );
});

test("the entry survives while you are standing on the page", () => {
  assert.ok(
    labels(
      flags({ previewsEnabled: false, pathname: "/apps/blog/pull-requests" }),
    ).includes("pullRequests"),
  );
});

test("the SETTINGS entry is always there, disabled when the app cannot use it", () => {
  const github = settingsItem(true);
  assert.ok(github, "a GitHub app must reach the settings");
  assert.equal(github!.disabledReason, undefined);
  assert.equal(github!.requires, "manage_previews");

  const other = settingsItem(false);
  assert.ok(other, "a non-GitHub app must still SEE that the feature exists");
  assert.equal(other!.disabledReason, "previewsNeedGithub");
});

test("the app menu offers Cron jobs only when they are switched on", () => {
  assert.ok(labels(flags()).includes("cronJobs"));
  assert.ok(!labels(flags({ cronsEnabled: false })).includes("cronJobs"));
});

test("Cron jobs does not need a GitHub app, unlike Pull requests", () => {
  const f = flags({ isGithubApp: false });
  assert.ok(labels(f).includes("cronJobs"));
  assert.ok(!labels(f).includes("pullRequests"));
});

test("the Cron jobs entry survives while you are standing on it", () => {
  const f = flags({ cronsEnabled: false, pathname: "/apps/blog/cron-jobs" });
  assert.ok(labels(f).includes("cronJobs"));
});

test("the Cron jobs entry is gated on manage_crons", () => {
  const operational = appNav("blog", flags())
    .flatMap((s) => s.items)
    .find((i) => i.label === "cronJobs");
  assert.equal(operational?.requires, "manage_crons");
});

test("Cron jobs has no settings entry of its own - the switch is under Advanced", () => {
  for (const nav of [appSettingsNav("blog"), databaseSettingsNav("db_1")]) {
    assert.ok(!nav.flatMap((s) => s.items).some((i) => i.label === "cronJobs"));
    assert.ok(nav.flatMap((s) => s.items).some((i) => i.label === "advanced"));
  }
});

test("Activity sits just before Settings, never in a settings menu", () => {
  const menus = [
    appNav("blog", flags()),
    databaseNav("db_1", {
      pathname: "/storage/databases/db_1",
      consoleAcknowledged: false,
      cronsEnabled: false,
    }),
  ];
  for (const nav of menus) {
    const items = nav.flatMap((s) => s.items);
    const activity = items.at(-2);
    assert.equal(activity?.label, "activity");
    assert.equal(activity?.requires, "view_activity");
    assert.equal(items.at(-1)?.label, "settings");
  }
  for (const nav of [appSettingsNav("blog"), databaseSettingsNav("db_1")]) {
    assert.ok(!nav.flatMap((s) => s.items).some((i) => i.label === "activity"));
  }
});

test("a database gets Cron jobs on the same rule", () => {
  const dbLabels = (
    cronsEnabled: boolean,
    pathname = "/storage/databases/db_1",
  ) =>
    databaseNav("db_1", { pathname, consoleAcknowledged: false, cronsEnabled })
      .flatMap((s) => s.items)
      .map((i) => i.label);

  assert.ok(dbLabels(true).includes("cronJobs"));
  assert.ok(!dbLabels(false).includes("cronJobs"));
  assert.ok(
    dbLabels(false, "/storage/databases/db_1/cron-jobs").includes("cronJobs"),
  );
});

test("AI agents is personal: it follows Account, and the team keeps only its switch", () => {
  const section = (title: "team" | "account" | "system") =>
    SETTINGS_NAV.find((s) => s.title === title)?.items.map((i) => i.href) ?? [];
  assert.deepEqual(section("account").slice(0, 3), [
    "/settings/account",
    "/settings/preferences",
    "/settings/agents",
  ]);
  const team = section("team");
  for (const gone of ["/settings/mcp", "/settings/dns"])
    assert.ok(!team.includes(gone), `${gone} lives in General now`);
  const agents = SETTINGS_NAV.flatMap((s) => s.items).find(
    (i) => i.href === "/settings/agents",
  );
  assert.equal(agents?.requires, "manage_mcp");
});

test("the Console chip follows the app's own switch, not just a running container", () => {
  assert.ok(labels(flags()).includes("console"));
  assert.ok(!labels(flags({ consoleEnabled: false })).includes("console"));
  assert.ok(!labels(flags({ running: false })).includes("console"));
});

test("the sidebar swaps to a sub-menu only where there is one", () => {
  const at = (p: string) => sidebarMenuFor(p).menu;
  assert.equal(at("/"), "main");
  assert.equal(at("/deployments"), "main");
  assert.equal(at("/storage"), "main");
  assert.equal(at("/apps/shop"), "service");
  assert.equal(at("/apps/shop/logs"), "service");
  assert.equal(at("/apps/shop/settings"), "service-settings");
  assert.equal(at("/apps/shop/settings/deployments"), "service-settings");
  assert.equal(at("/storage/databases/db_1"), "service");
  assert.equal(at("/storage/databases/db_1/settings"), "service-settings");
  assert.equal(at("/settings"), "settings");
  assert.equal(at("/settings/servers"), "settings");
  assert.equal(at("/apps/shop/settings-preview"), "service");
  assert.equal(at("/extensions/debug"), "main");
  assert.equal(sidebarMenuFor("/apps/shop/settings").appSlug, "shop");
  assert.equal(sidebarMenuFor("/storage/databases/db_1").dbId, "db_1");
  assert.equal(sidebarMenuFor("/").appSlug, null);
});

test("System closes on Deplo, wearing the mark", () => {
  const system = SETTINGS_NAV.find((s) => s.title === "system");
  assert.ok(system, "the System group disappeared");
  assert.deepEqual(
    system.items.map((i) => i.href),
    [
      "/settings/servers",
      "/settings/certificates",
      "/settings/users",
      "/settings/teams",
      "/settings/network-logs",
      "/settings/extensions",
      "/settings/platform",
    ],
  );
  assert.equal(system.items.at(-1)?.icon, PlatformIcon);
});

test("Network logs shows only to an admin of an instance with Origin", () => {
  const logs = SETTINGS_NAV.flatMap((s) => s.items).find(
    (i) => i.href === "/settings/network-logs",
  )!;
  assert.equal(canSee(logs, new Set([ORIGIN_NAV]), true), true);
  assert.equal(canSee(logs, new Set([ORIGIN_NAV]), false), false);
  assert.equal(canSee(logs, new Set(), true), false);
});

test("Resources shows only to a team that has something there", () => {
  const resources = SETTINGS_NAV.flatMap((s) => s.items).find(
    (i) => i.href === "/settings/resources",
  )!;
  assert.equal(canSee(resources, new Set(), true), false);
  assert.equal(canSee(resources, new Set([RESOURCES_NAV]), false), true);
});

test("Monitoring of whole servers shows only to whoever may read their load", () => {
  const monitoring = NAV.flatMap((s) => s.items).find(
    (i) => i.href === "/monitoring",
  )!;
  const customer = new Set(["view_metrics"]);
  assert.equal(canSee(monitoring, customer, false), false);
  assert.equal(
    canSee(monitoring, new Set([...customer, SERVER_LOAD_NAV]), false),
    true,
  );
});

test("Migrations is a tab of the Platform page, not a page of its own", () => {
  const hrefs = SETTINGS_NAV.flatMap((s) => s.items.map((i) => i.href));
  assert.ok(!hrefs.includes("/settings/migrations"));
  const deplo = SETTINGS_NAV.flatMap((s) => s.items).find(
    (i) => i.href === "/settings/platform",
  );
  assert.equal(deplo?.requiresAdmin, true);
});

test("a kebab-case page names its camelCase nav label in the breadcrumb", () => {
  assert.equal(segmentLabelKey("instance-roles"), "instanceRoles");
  assert.equal(segmentLabelKey("agents"), "aiAgents");
  assert.equal(segmentLabelKey("platform"), "instance");
  assert.equal(segmentLabelKey("servers"), "servers");
});

test("only an App kept updated from the App Store has an Updates section", () => {
  const settings = (managed: boolean) =>
    appSettingsNav("blog", false, [], managed)
      .flatMap((s) => s.items)
      .map((i) => i.label);
  assert.equal(settings(true)[2], "updates", "right after General");
  assert.ok(!settings(false).includes("updates"));
});
