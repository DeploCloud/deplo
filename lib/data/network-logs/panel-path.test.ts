import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";

import { hidePanelToken } from "./panel-path";

for (const [path, shown] of [
  ["/activate/s3cret", "/activate/…"],
  ["/register/s3cret", "/register/…"],
  ["/moving/dmv_s3cret", "/moving/…"],
  ["/api/login-link/s3cret", "/api/login-link/…"],
  ["/api/apps/prj_1/deploy-hook/s3cret", "/api/apps/prj_1/deploy-hook/…"],
  ["/api/git/webhook/s3cret", "/api/git/webhook/…"],
  [
    "/api/extensions/ext_1/hooks/paid/s3cret",
    "/api/extensions/ext_1/hooks/paid/…",
  ],
  ["/api/auth/reset-password/s3cret", "/api/auth/reset-password/…"],
] as const)
  test(`hides the token of ${shown}`, () => {
    assert.equal(hidePanelToken(path), shown);
    assert.equal(hidePanelToken(`${path}/more`), shown);
    assert.equal(
      hidePanelToken(`/${path.toUpperCase()}`),
      `/${path.toUpperCase().slice(0, shown.length - 1)}…`,
    );
  });

test("leaves every other path as it is", () => {
  for (const path of ["/", "/acme/apps/web", "/register", "/api/graphql"])
    assert.equal(hidePanelToken(path), path);
});

test("every address of the panel with a token in it is hidden", () => {
  const routes = readdirSync("app", { recursive: true, withFileTypes: true })
    .filter((e) => /^(page|route)\.tsx?$/.test(e.name))
    .map((e) =>
      `${e.parentPath}`.replace(/^app/, "").replace(/\/\([^)]*\)/g, ""),
    )
    .filter((p) => /\[(token|secret|key|code)\]/.test(p));
  assert.ok(routes.length >= 4, routes.join());
  for (const route of routes) {
    const path = route.replace(/\[(token|secret|key|code)\]/, "s3cret");
    assert.doesNotMatch(hidePanelToken(path), /s3cret/, route);
  }
});
