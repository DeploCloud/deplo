import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { buildSchema, parse, validate } from "graphql";
import { createTranslator } from "next-intl";

import { NAV, SERVER_LOAD_NAV } from "@/components/layout/nav-config/main-nav";
import { canSee } from "@/components/layout/nav-config/nav-item";
import { SETTINGS_NAV } from "@/components/layout/nav-config/settings-nav";
import { messagesFor } from "@/lib/i18n/catalog";
import {
  HOSTING_NAV,
  RESOURCES_NAV,
} from "@/components/layout/nav-config/settings-nav";
import { EXTENSION_SETTINGS_NAV } from "@/lib/extensions/settings-permission";
import { ALL_CAPABILITIES } from "@/lib/types/identity";
import { SEARCH_QUERY } from "./search-query";
import {
  teamPageEntries,
  countOwnedPages,
  matchOwnedPages,
  ownedPageEntries,
  PALETTE_APP_FLAGS,
  PALETTE_DB_FLAGS,
  appPageEntries,
  dbPageEntries,
  isNamedBy,
  matchEntries,
  staticEntries,
  type Entry,
} from "./entries";

const t = createTranslator({
  locale: "en",
  messages: messagesFor("en"),
  namespace: "shell",
});

test("every nav destination is in the catalogue, and no way-out row is", () => {
  const entries = staticEntries(t);
  const labels = new Set(entries.map((e) => e.label));
  for (const section of [...NAV, ...SETTINGS_NAV]) {
    for (const item of section.items) {
      const label = t(`nav.label.${item.label}`);
      if (section.backLink || item.disabledReason) {
        assert.ok(
          !entries.some(
            (e) => e.id === `nav:${item.href}` && e.label === label,
          ),
          `"${label}" is a way out of a menu, not a destination`,
        );
        continue;
      }
      assert.ok(labels.has(label), `missing "${label}"`);
    }
  }
});

test("labels and hints come from nav-config, never rewritten", () => {
  const byId = new Map(staticEntries(t).map((e) => [e.id, e]));
  for (const section of [...NAV, ...SETTINGS_NAV]) {
    for (const item of section.items) {
      if (section.backLink || item.disabledReason) continue;
      const entry = byId.get(`nav:${item.href}`);
      assert.ok(entry, item.href);
      assert.equal(entry.label, t(`nav.label.${item.label}`));
      assert.equal(entry.hint, t(`nav.tip.${item.tooltip}`));
    }
  }
});

test("ids are unique - cmdk selects by value, a duplicate breaks Enter", () => {
  for (const [what, entries] of [
    ["static", staticEntries(t)],
    ["app pages", appPageEntries("blog", t)],
    ["database pages", dbPageEntries("db_1", t)],
  ] as [string, Entry[]][]) {
    const ids = entries.map((e) => e.id);
    assert.equal(new Set(ids).size, ids.length, `${what} has a duplicate id`);
  }
});

test("capability gates hide what the viewer does not hold", () => {
  const logs = staticEntries(t).find((e) => e.label === "Logs");
  assert.ok(logs);
  assert.equal(canSee(logs, new Set(), false), false);
  assert.equal(canSee(logs, new Set(["view_logs"]), false), true);

  const admin = staticEntries(t).find((e) => e.requiresAdmin);
  assert.ok(admin);
  assert.equal(canSee(admin, new Set(ALL_CAPABILITIES), false), false);
  assert.equal(canSee(admin, new Set(ALL_CAPABILITIES), true), true);
});

test("matching prefers a label prefix, then a word, then the hint", () => {
  const ranked = matchEntries(staticEntries(t), "deploy");
  assert.equal(
    ranked[0]?.label,
    "Deployments",
    "the label that starts with it",
  );
  assert.ok(
    ranked.some((e) => e.label === "App Store"),
    "a hint-only match still lands, further down",
  );

  assert.ok(
    matchEntries(staticEntries(t), "api tokens").some(
      (e) => e.label === "API tokens",
    ),
  );
  assert.deepEqual(matchEntries(staticEntries(t), "xyzzy"), []);
  assert.equal(
    matchEntries(staticEntries(t), "").length,
    staticEntries(t).length,
  );
});

test("a page found by a keyword alone is not one the query names", () => {
  const found = matchEntries(staticEntries(t), "web");
  assert.ok(found.length > 0);
  assert.ok(found.some((e) => !isNamedBy(e, "web")));
  const [first] = matchEntries(staticEntries(t), "deploy");
  assert.ok(isNamedBy(first!, "deploy"));
  assert.ok(isNamedBy(first!, ""));
});

test("an app's pages stay inside its own app", () => {
  const entries = appPageEntries("blog", t);
  const labels = entries.map((e) => e.label);
  for (const want of ["Overview", "Logs", "Settings"]) {
    assert.ok(labels.includes(want), `missing "${want}"`);
  }
  for (const entry of entries) {
    assert.ok(
      entry.href.startsWith("/apps/blog"),
      `${entry.label} leaves the app: ${entry.href}`,
    );
  }
});

test("a feature switched off is not offered; switched on it is", () => {
  const closed = appPageEntries("blog", t).map((e) => e.label);
  assert.ok(!closed.includes("Console"), "console is a dead end while off");
  assert.ok(!closed.includes("Cron jobs"));

  const open = appPageEntries("blog", t, {
    ...PALETTE_APP_FLAGS,
    running: true,
    consoleEnabled: true,
    cronsEnabled: true,
  }).map((e) => e.label);
  assert.ok(open.includes("Console"));
  assert.ok(open.includes("Cron jobs"));
});

test("an app's own switches decide which of its pages are reachable", () => {
  const pagesOf = (features: {
    pullRequests: boolean;
    cronJobs: boolean;
    console: boolean;
    updates: boolean;
  }) =>
    ownedPageEntries(
      [{ id: "p1", slug: "blog", name: "blog", logo: null, features }],
      [],
      t,
    ).map((e) => e.label);

  const on = pagesOf({
    pullRequests: true,
    cronJobs: true,
    console: true,
    updates: true,
  });
  for (const label of ["Console", "Cron jobs", "Pull requests", "Updates"]) {
    assert.ok(on.includes(label), `"${label}" is switched on`);
  }

  const off = pagesOf({
    pullRequests: false,
    cronJobs: false,
    console: false,
    updates: false,
  });
  for (const label of ["Console", "Cron jobs", "Pull requests", "Updates"]) {
    assert.ok(!off.includes(label), `"${label}" is switched off`);
  }

  const unknown = ownedPageEntries(
    [{ id: "p2", slug: "quiet", name: "quiet", logo: null }],
    [],
    t,
  ).map((e) => e.label);
  assert.ok(!unknown.includes("Console"));
});

test("no two rows wear the same label", () => {
  const labels = staticEntries(t).map((e) => e.label);
  const twice = labels.filter((l, i) => labels.indexOf(l) !== i);
  assert.deepEqual(twice, [], `duplicated: ${twice.join(", ")}`);
});

test("the palette's own query is valid against the schema", () => {
  const errors = validate(
    buildSchema(readFileSync("lib/graphql/schema.graphql", "utf8")),
    parse(SEARCH_QUERY),
  );
  assert.deepEqual(
    errors.map((e) => e.message),
    [],
  );
});

const KNOWN_APPS = [
  { id: "prj_1", slug: "deplo-web", name: "deplo-web", logo: null },
  { id: "prj_2", slug: "gamewatcher", name: "GameWatcher", logo: null },
];
const KNOWN_DBS = [{ id: "db_1", name: "main", type: "postgres", logo: null }];
const OWNED = ownedPageEntries(KNOWN_APPS, KNOWN_DBS, t);

test("every owned page names its owner and has a unique id", () => {
  assert.ok(OWNED.length > 0);
  assert.ok(
    OWNED.every((e) => e.owner),
    "a page with no owner would render as one of Deplo's own",
  );
  const ids = OWNED.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("two words reach one app's page: 'Deplo variables'", () => {
  assert.deepEqual(
    matchOwnedPages(OWNED, "Deplo variables").map((e) => [
      e.owner?.name,
      e.label,
      e.href,
    ]),
    [["deplo-web", "Environment", "/apps/deplo-web/environment"]],
  );
});

test("two words reach a page nav-config spells exactly", () => {
  const hits = matchOwnedPages(OWNED, "gamewatcher domains");
  assert.deepEqual(
    hits.map((e) => [e.owner?.name, e.label]),
    [["GameWatcher", "Domains"]],
  );
  assert.equal(hits[0]?.href, "/apps/gamewatcher/domains");
});

test("one word naming a page reaches every app's copy of it", () => {
  assert.deepEqual(
    matchOwnedPages(OWNED, "domains").map((e) => [e.owner?.name, e.label]),
    [
      ["deplo-web", "Domains"],
      ["GameWatcher", "Domains"],
    ],
  );
  assert.deepEqual(
    matchOwnedPages(OWNED, ""),
    [],
    "nothing typed, nothing to show",
  );
});

test("a word that names the app is spent on the app, not on its pages", () => {
  assert.deepEqual(
    matchOwnedPages(OWNED, "deplo").map((e) => e.owner?.name),
    [],
  );
});

test("the cap counts, and the total behind it is knowable", () => {
  assert.equal(countOwnedPages(OWNED, "logs"), 3, "two apps and a database");
  assert.equal(matchOwnedPages(OWNED, "logs", 2).length, 2);
  assert.equal(
    matchOwnedPages(OWNED, "logs", Number.POSITIVE_INFINITY).length,
    countOwnedPages(OWNED, "logs"),
  );
});

test("a resource's own tab outranks the same name inside its settings", () => {
  const hits = matchOwnedPages(OWNED, "Deplo deployments");
  assert.deepEqual(
    hits.map((e) => e.href),
    ["/apps/deplo-web/deployments", "/apps/deplo-web/settings/deployments"],
  );
});

test("a word naming neither the owner nor the page rules the row out", () => {
  assert.deepEqual(matchOwnedPages(OWNED, "Deplo domains xyzzy"), []);
});

test("databases answer the same way", () => {
  const hits = matchOwnedPages(OWNED, "main backups");
  assert.deepEqual(
    hits.map((e) => [e.owner?.kind, e.owner?.name, e.label]),
    [["database", "main", "Backups"]],
  );
});

test("the list is capped, so one common word cannot flood the palette", () => {
  const many = ownedPageEntries(
    Array.from({ length: 40 }, (_, i) => ({
      id: `prj_${i}`,
      slug: `app-${i}`,
      name: `app-${i}`,
      logo: null,
    })),
    [],
    t,
  );
  assert.equal(matchOwnedPages(many, "app logs", 8).length, 8);
});

test("an app is named by its slug too, as it is on the server", () => {
  const owned = ownedPageEntries(
    [{ id: "prj_9", slug: "acme-api-prod", name: "API", logo: null }],
    [],
    t,
  );
  assert.deepEqual(
    matchOwnedPages(owned, "acme logs").map((e) => e.label),
    ["Logs"],
  );
});

test("the palette navigates and nothing else", () => {
  const stat = staticEntries(t);
  assert.deepEqual(
    stat.filter((e) => e.group === "Actions"),
    [],
  );
  for (const row of [
    ...stat,
    ...appPageEntries("blog", t),
    ...dbPageEntries("d", t),
  ])
    assert.ok(row.href.startsWith("/"), `${row.label}: ${row.href}`);
  assert.ok(stat.some((e) => e.label === "New app" && e.href === "/new"));
});

test("a row is findable by what its capability is called", () => {
  const all = staticEntries(t);
  const label = (q: string) => matchEntries(all, q).map((e) => e.label);

  assert.deepEqual(label("connect ai agents"), ["AI agents"]);
  assert.deepEqual(label("claude"), ["AI agents"], "a curated keyword");
  assert.deepEqual(
    label("automatic dns"),
    ["General"],
    "its old page is a card there",
  );
  assert.deepEqual(label("secrets"), ["Variables"]);
  assert.deepEqual(label("discord"), ["Notifications"]);

  const owned = ownedPageEntries(
    [{ id: "p1", slug: "blog", name: "blog", logo: null }],
    [],
    t,
  );
  assert.deepEqual(
    matchOwnedPages(owned, "blog basic auth").map((e) => e.label),
    ["Access"],
  );
});

test("two apps may share a display name - the same app in two environments", () => {
  const owned = ownedPageEntries(
    [
      { id: "p1", slug: "api-prod", name: "API", logo: null },
      { id: "p2", slug: "api-staging", name: "API", logo: null },
    ],
    [],
    t,
  );
  const which = (q: string) => matchOwnedPages(owned, q).map((e) => e.href);

  assert.deepEqual(which("staging logs"), ["/apps/api-staging/logs"]);
  assert.deepEqual(which("prod logs"), ["/apps/api-prod/logs"]);
  assert.deepEqual(which("api logs").sort(), [
    "/apps/api-prod/logs",
    "/apps/api-staging/logs",
  ]);
});

test("an app called after a page does not take that word away from everyone", () => {
  const owned = ownedPageEntries(
    [
      { id: "p1", slug: "logs", name: "logs", logo: null },
      { id: "p2", slug: "blog", name: "blog", logo: null },
    ],
    [],
    t,
  );
  assert.deepEqual(
    matchOwnedPages(owned, "logs").map((e) => e.owner?.name),
    ["logs", "blog"],
  );
});

test("an accent is not a different letter", () => {
  const owned = ownedPageEntries(
    [{ id: "p1", slug: "muc", name: "Café Münchén", logo: null }],
    [],
    t,
  );
  for (const q of ["cafe logs", "café logs", "munchen logs", "münchén logs"]) {
    assert.equal(matchOwnedPages(owned, q).length, 1, q);
  }
});

test("a word that only PREFIXES a page name still names the app", () => {
  const owned = ownedPageEntries(
    [
      { id: "p1", slug: "deplo-web", name: "deplo-web", logo: null },
      { id: "p2", slug: "blog", name: "blog", logo: null },
    ],
    [],
    t,
  );
  assert.deepEqual(matchOwnedPages(owned, "deplo"), []);
  assert.equal(
    matchOwnedPages(owned, "deployments").length,
    4,
    "both apps, both tabs",
  );
});

test("every gate names a capability that exists", () => {
  const rows = [
    ...staticEntries(t),
    ...appPageEntries("blog", t),
    ...dbPageEntries("db_1", t),
    ...teamPageEntries([{ id: "t2", name: "Acme", slug: "acme" }], "t1", t),
  ];
  const known = new Set<string>([
    ...ALL_CAPABILITIES,
    EXTENSION_SETTINGS_NAV,
    HOSTING_NAV,
    RESOURCES_NAV,
    SERVER_LOAD_NAV,
  ]);
  for (const row of rows) {
    for (const cap of [row.requires, ...(row.requiresAny ?? [])]) {
      if (!cap) continue;
      assert.ok(known.has(cap), `"${row.label}" is gated on "${cap}"`);
    }
  }
});

test("a capability's words reach the row it gates, wherever the row is", () => {
  const inTeam = teamPageEntries(
    [{ id: "t2", name: "Acme", slug: "acme" }],
    "t1",
    t,
  );
  assert.deepEqual(
    matchEntries(inTeam, "manage registries").map((e) => e.label),
    ["Registries"],
    "and not only in the active team's copy",
  );
});

test("a database's pages stay inside that database", () => {
  const entries = dbPageEntries("db_1", t);
  const labels = entries.map((e) => e.label);

  for (const want of [
    "Overview",
    "Logs",
    "Backups",
    "Settings",
    "Connection",
  ]) {
    assert.ok(labels.includes(want), `missing "${want}"`);
  }
  for (const entry of entries) {
    assert.ok(
      entry.href.startsWith("/storage/databases/db_1"),
      `${entry.label} leaves the database: ${entry.href}`,
    );
  }
  const hrefs = entries.map((e) => e.href);
  assert.equal(new Set(hrefs).size, hrefs.length, "no destination twice");
});

test("a database's switched-off tabs are not offered either", () => {
  const off = dbPageEntries("db_1", t);
  assert.ok(!off.map((e) => e.label).includes("Cron jobs"));

  const on = dbPageEntries("db_1", t, {
    ...PALETTE_DB_FLAGS,
    cronsEnabled: true,
  });
  assert.ok(on.map((e) => e.label).includes("Cron jobs"));
});

test("folding never invents a word across two real ones", () => {
  const pages = appPageEntries("blog", t);
  assert.deepEqual(
    matchEntries(pages, "ssl").map((e) => e.label),
    ["Domains"],
    "and not Access, which only spelled it across a word boundary",
  );

  const rows = [
    {
      id: "x",
      label: "better-auth-docs",
      icon: staticEntries(t)[0]!.icon,
      group: "Apps",
      href: "/x",
    },
  ];
  assert.equal(matchEntries(rows, "better auth").length, 1);
  assert.equal(matchEntries(rows, "betterauth").length, 1);
  assert.equal(matchEntries(rows, "authdocs").length, 1);
});

test("the words people type reach the page that answers them", () => {
  const stat = staticEntries(t);
  const expected: [string, string][] = [
    ["2fa", "Security"],
    ["totp", "Security"],
    ["smtp", "Notifications"],
    ["registry", "Registries"],
    ["dockerhub", "Registries"],
    ["permissions", "Roles"],
    ["apikey", "API tokens"],
    ["migrate", "Migrations"],
    ["rollback", "Deployments"],
    ["cleanup", "Servers"],
  ];
  for (const [typed, page] of expected) {
    assert.ok(
      matchEntries(stat, typed).some((e) => e.label === page),
      `"${typed}" should reach ${page}`,
    );
  }

  const tabs = appPageEntries("blog", t);
  for (const typed of ["ssl", "https", "certificate"]) {
    assert.deepEqual(
      matchEntries(tabs, typed).map((e) => e.label),
      ["Domains"],
      typed,
    );
  }
});
