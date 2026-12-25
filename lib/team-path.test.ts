import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";

import {
  RESERVED_TEAM_SLUGS,
  flatPath,
  pickActiveTeam,
  pickTeamSlug,
  TeamUnavailableError,
  teamSlugFromPath,
  withTeam,
  safeNext,
} from "./team-path";

test("prefixes a dashboard path, query and hash included", () => {
  assert.equal(withTeam("/apps/web", "acme"), "/acme/apps/web");
  assert.equal(
    withTeam("/apps/web/deployments/dep_1", "acme"),
    "/acme/apps/web/deployments/dep_1",
  );
  assert.equal(
    withTeam("/logs?app=web#tail", "acme"),
    "/acme/logs?app=web#tail",
  );
  assert.equal(withTeam("/", "acme"), "/acme");
  assert.equal(withTeam("/settings", "acme"), "/acme/settings");
});

test("leaves a path that belongs to no team", () => {
  for (const p of [
    "/login",
    "/login?next=%2Fapps",
    "/setup",
    "/register/tok_1",
    "/activate/tok_1",
    "/welcome",
    "/takeover",
    "/moving/dmv_abc",
    "/oauth/consent",
    "/api/graphql",
    "/api/apps/prj_1/logs",
    "/install",
    "/_next/static/x",
  ])
    assert.equal(withTeam(p, "acme"), p);
});

test("leaves an asset alone, page or not", () => {
  assert.equal(withTeam("/app-store", "acme"), "/acme/app-store");
  assert.equal(withTeam("/templates", "acme"), "/acme/templates");
  assert.equal(withTeam("/templates/n8n.svg", "acme"), "/templates/n8n.svg");
  assert.equal(withTeam("/logo.svg", "acme"), "/logo.svg");
  assert.equal(
    withTeam("/engines/postgres.svg", "acme"),
    "/engines/postgres.svg",
  );
  assert.equal(withTeam("/sw.js", "acme"), "/sw.js");
});

test("leaves anything that is not an internal path", () => {
  for (const p of [
    "https://deplo.build/docs",
    "//example.com/x",
    "mailto:a@b.c",
    "#tail",
    "?tab=1",
    "apps/web",
    "",
  ])
    assert.equal(withTeam(p, "acme"), p);
});

test("is idempotent and needs a slug", () => {
  assert.equal(withTeam("/acme/apps/web", "acme"), "/acme/apps/web");
  assert.equal(withTeam("/apps/web", null), "/apps/web");
  assert.equal(withTeam("/apps/web", ""), "/apps/web");
});

test("reads the team out of a path", () => {
  assert.equal(teamSlugFromPath("/acme/apps/web"), "acme");
  assert.equal(teamSlugFromPath("/acme"), "acme");
  assert.equal(teamSlugFromPath("/apps/web"), null);
  assert.equal(teamSlugFromPath("/settings/members"), null);
  assert.equal(teamSlugFromPath("/moving/dmv_abc"), null);
  assert.equal(teamSlugFromPath("/logo.svg"), null);
  assert.equal(teamSlugFromPath("/"), null);
});

test("flatPath is the inverse of withTeam", () => {
  for (const p of ["/", "/apps/web", "/logs?app=web", "/settings/members"])
    assert.equal(flatPath(withTeam(p, "acme")), p);
  assert.equal(flatPath("/apps/web"), "/apps/web");
  assert.equal(flatPath("/login"), "/login");
  assert.equal(flatPath("/acme"), "/");
});

test("every first segment the app tree serves is reserved", () => {
  const root = path.join(process.cwd(), "app");
  const segments: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith("(")) {
      for (const child of readdirSync(path.join(root, entry.name), {
        withFileTypes: true,
      }))
        if (child.isDirectory()) segments.push(child.name);
      continue;
    }
    segments.push(entry.name);
  }
  for (const seg of segments) {
    if (seg.includes(".") || seg.startsWith("[")) continue;
    assert.ok(
      RESERVED_TEAM_SLUGS.has(seg),
      `"${seg}" is a route but not a reserved team slug`,
    );
  }
});

test("mints a slug that is free and never a route name", () => {
  assert.equal(pickTeamSlug("Idra Arts", []), "idra-arts");
  assert.equal(pickTeamSlug("Idra Arts", ["idra-arts"]), "idra-arts-2");
  assert.equal(
    pickTeamSlug("Idra Arts", ["idra-arts", "idra-arts-2"]),
    "idra-arts-3",
  );
  assert.equal(pickTeamSlug("Apps", []), "apps-2");
  assert.equal(pickTeamSlug("Settings", []), "settings-2");
  assert.equal(pickTeamSlug("!!!", []), "team");
  for (const name of ["Apps", "Logs", "New", "API", "Login"])
    assert.equal(teamSlugFromPath(`/${pickTeamSlug(name, [])}`) !== null, true);
});

test("the URL's team wins over the last visited one", () => {
  const teams = [
    { id: "team_a", slug: "acme" },
    { id: "team_b", slug: "idra" },
  ];
  const pick = (url: string | null, cookie?: string | null) =>
    pickActiveTeam(teams, url, cookie).id;

  assert.equal(pick("idra", "acme"), "team_b");
  assert.equal(pick(null, "acme"), "team_a");
  assert.equal(pick(null, null), "team_a", "falls back to the first team");
  assert.equal(pick("team_b"), "team_b");
  assert.equal(pick(null, "team_b"), "team_b");
  assert.equal(pick(null, "stranger"), "team_a", "a stale cookie is forgotten");
  assert.equal(pick("", ""), "team_a");
});

test("a team the request names that is not the caller's is refused, never swapped", () => {
  const teams = [
    { id: "team_a", slug: "acme" },
    { id: "team_b", slug: "idra" },
  ];
  for (const [url, cookie] of [
    ["team_stranger", "idra"],
    ["stranger", null],
  ] as const)
    assert.throws(
      () => pickActiveTeam(teams, url, cookie),
      (e: unknown) =>
        e instanceof TeamUnavailableError &&
        e.status === 403 &&
        e.message.includes(`"${url}"`),
    );
});

test("a path that already names a team is left alone", () => {
  assert.equal(withTeam("/idra", "acme"), "/idra");
  assert.equal(withTeam("/idra/apps/web", "acme"), "/idra/apps/web");
  assert.equal(withTeam("/acme", "acme"), "/acme");
});

test("the root keeps its query where it belongs", () => {
  assert.equal(withTeam("/?project=prj_1", "acme"), "/acme?project=prj_1");
  assert.equal(withTeam("/#tail", "acme"), "/acme#tail");
});

test("safeNext: sign-in returns only to known same-origin shapes", () => {
  for (const ok of [
    "/new?compose=https%3A%2F%2Fgithub.com%2Facme%2Fapp",
    "/acme/new?compose=x",
    "/new",
    "/invite/abc_1",
    "/oauth/consent?client_id=x",
    "/acme",
    "/acme/apps/new-thing",
    "/acme?link=switched",
    "/acme/apps/web?link=switched",
  ])
    assert.equal(safeNext(ok), ok, ok);
  for (const bad of [
    null,
    "//evil.com/new",
    "https://evil.com/new",
    "/\\evil.com/new",
    "/api/apps/web",
    "/login",
    "/acme/apps/web/logs",
    "/api?link=switched",
    "/acme?link=expired",
    "/acme/apps/../../evil",
    "/a/b/new",
    "/new#x",
  ])
    assert.equal(safeNext(bad), "/", String(bad));
});
