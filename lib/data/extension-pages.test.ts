import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PGlite } from "@electric-sql/pglite";
import { asc, eq, ne } from "drizzle-orm";
import { NextRequest } from "next/server";

import { runWithIdentity } from "../auth/request-context";
import { makeTestDb, truncateAll, type TestDb } from "../db/test-harness";
import { __setTestDb, __resetTestDb } from "../db/client";
import {
  extensionDecisions,
  extensionInstallations,
} from "../db/schema/control-plane/extensions";
import { teams, users } from "../db/schema/control-plane/identity";
import { instanceSettings } from "../db/schema/control-plane/instance";
import {
  membershipCapabilities,
  teamRoleCapabilities,
} from "../db/schema/control-plane/access-control";
import {
  signContextToken,
  verifyContextToken,
} from "../extensions/context-token";
import { packDepx } from "../extensions/depx-test-helpers";
import { installationDir } from "../extensions/files";
import { STORAGE_SCHEMA } from "../extensions/judge";
import { install, probeWorker } from "../extensions/host/host-test-helpers";
import { stopHost } from "../extensions/host/process";
import { nowIso } from "../ids";
import { seedIdentity, TEAM_A, TEAM_B, USER_1 } from "./identity-test-helpers";
import { listExtensionPages } from "./extension-pages";

import { POST as call } from "@/app/api/extensions/[id]/call/route";
import { POST as renew } from "@/app/api/extensions/[id]/token/route";
import { GET as asset } from "@/app/api/extensions/[id]/ui/[[...path]]/route";

const VIEWER = "user_viewer";
const STRANGER = "user_stranger";
const SESSION = "sess_1";

const WORKER = `
const call = (a, i) => globalThis.__deplo.call(a, i);
export const functions = {
  "pages.echo": async (input) => {
    await call("storage.write", { key: "last", value: input });
    return { echo: await call("storage.read", { key: "last" }) };
  },
  "pages.env": () => "env",
  "pages.own": () => "own",
};
`;

const pagesDepx = (actions: Record<string, string>, slug = "pages") =>
  packDepx(
    {
      slug,
      name: "Pages",
      permissions: ["storage.read", "storage.write"],
      user_permissions: [
        {
          name: `ext.${slug}.own`,
          label: "Own",
          reach: "team",
          defaults: { owner: true, member: true, viewer: true },
        },
      ],
      actions,
      ui: {
        entry: "dist/index.mjs",
        styles: "dist/style.css",
        icon: "static/icon.svg",
        pages: [
          { path: "/", title: "Pages" },
          { path: "/more", title: "More", icon: "static/more.svg" },
        ],
      },
      worker: probeWorker(5_000),
    },
    WORKER,
    {
      "dist/index.mjs": "document.body.textContent = 'hi';\n",
      "dist/style.css": "body { color: red; }\n",
      "static/icon.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
      "static/more.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
      "locales/en.json": JSON.stringify({
        "pages./.title": "Pages",
        "pages./more.title": "More",
      }),
      "locales/it.json": JSON.stringify({ "pages./.title": "Pagine" }),
    },
  );

let db: TestDb;
let pg: PGlite;
let pages: string;

before(async () => {
  ({ db, pg } = await makeTestDb());
  __setTestDb(db);
});

after(async () => {
  stopHost();
  __resetTestDb();
  await pg.close();
});

beforeEach(async () => {
  process.env.DEPLO_DATA_DIR = mkdtempSync(join(tmpdir(), "deplo-pages-"));
  await truncateAll(pg);
  await seedIdentity(db, {
    users: [
      { id: USER_1, teamId: TEAM_A, role: "owner" },
      { id: VIEWER, teamId: TEAM_A, role: "viewer", capabilities: ["view"] },
      { id: STRANGER, teamId: TEAM_B, role: "owner" },
    ],
  });
  await db.insert(instanceSettings).values({
    id: "default",
    experimentalFeaturesEnabled: true,
    updatedAt: nowIso(),
  });
  pages = await install(
    pagesDepx({
      "pages.echo": "view",
      "pages.env": "manage_env",
      "pages.own": "ext.pages.own",
      "pages.gone": "view",
    }),
  );
});

const as = <T>(userId: string, fn: () => Promise<T>, sessionId = SESSION) =>
  runWithIdentity(
    { userId, teamId: userId === STRANGER ? TEAM_B : TEAM_A, sessionId },
    fn,
  );

const tokenFor = (userId: string, over: Record<string, string> = {}) =>
  signContextToken({
    installationId: pages,
    slug: "pages",
    userId,
    sessionId: SESSION,
    teamId: TEAM_A,
    ...over,
  }).token;

const params = <T>(p: T) => ({ params: Promise.resolve(p) });

async function run(
  userId: string,
  body: unknown,
  opts: { id?: string; sessionId?: string } = {},
) {
  const id = opts.id ?? pages;
  const res = await as(
    userId,
    () =>
      call(
        new NextRequest(`https://deplo.test/api/extensions/${id}/call`, {
          method: "POST",
          body: JSON.stringify(body),
        }),
        params({ id }),
      ),
    opts.sessionId,
  );
  return { status: res.status, body: await res.json() };
}

const decisions = () =>
  db
    .select()
    .from(extensionDecisions)
    // The install's own DDL decision is not the worker's.
    .where(ne(extensionDecisions.action, STORAGE_SCHEMA))
    .orderBy(asc(extensionDecisions.seq));

test("a click runs the function as the person, storage in the token's team", async () => {
  const r = await run(USER_1, {
    token: tokenFor(USER_1),
    fn: "pages.echo",
    input: { n: 1 },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ok: true, value: { echo: { n: 1 } } });
  assert.deepEqual(
    (await decisions()).map((d) => [d.action, d.decision, d.teamId]),
    [
      ["pages.echo", "allow", TEAM_A],
      ["storage.write", "allow", TEAM_A],
      ["storage.read", "allow", TEAM_A],
    ],
  );
});

test("a person's clicks have no limit of their own, only the installation's", async () => {
  // 61 clicks: past the 60 a minute PR #464 made up, under the 600 of the design.
  for (let i = 0; i < 61; i++) {
    const r = await run(USER_1, { token: tokenFor(USER_1), fn: "pages.echo" });
    assert.equal(r.status, 200, `click ${i}: ${JSON.stringify(r.body)}`);
  }
});

test("filter 3 refuses a function the person's role does not grant, before it runs", async () => {
  const viewer = await run(VIEWER, {
    token: tokenFor(VIEWER),
    fn: "pages.env",
  });
  assert.equal(viewer.status, 403);
  assert.equal(viewer.body.error.code, "FORBIDDEN");
  const owner = await run(USER_1, { token: tokenFor(USER_1), fn: "pages.env" });
  assert.deepEqual(owner.body, { ok: true, value: "env" });
  // The owner's role got the function's permission at install; a hand-picked set holds none.
  // The sidebar renders before any click, and it adopts the team's built-in roles.
  await as(USER_1, () => listExtensionPages("it"));
  const own = await run(USER_1, { token: tokenFor(USER_1), fn: "pages.own" });
  assert.deepEqual(own.body, { ok: true, value: "own" });
  const custom = await run(VIEWER, {
    token: tokenFor(VIEWER),
    fn: "pages.own",
  });
  assert.equal(custom.body.error.code, "FORBIDDEN");
  assert.deepEqual(
    (await decisions()).map((d) => [d.action, d.decision, d.reason]),
    [
      ["pages.env", "deny", "the person lacks the function's permission"],
      ["pages.env", "allow", null],
      ["pages.own", "allow", null],
      ["pages.own", "deny", "the person lacks the function's permission"],
    ],
  );
});

test("a function the manifest does not name is NOT_FOUND and opens no run", async () => {
  const r = await run(USER_1, { token: tokenFor(USER_1), fn: "nope" });
  assert.equal(r.status, 404);
  assert.equal(r.body.error.code, "NOT_FOUND");
  assert.equal((await decisions()).length, 0);
});

test("a paused worker answers UNAVAILABLE", async () => {
  await db
    .update(extensionInstallations)
    .set({ pausedUntil: new Date(Date.now() + 60_000).toISOString() })
    .where(eq(extensionInstallations.id, pages));
  const r = await run(USER_1, { token: tokenFor(USER_1), fn: "pages.echo" });
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, "UNAVAILABLE");
});

test("a refused click says why in the person's language", async () => {
  await db.update(users).set({ locale: "it" });
  const said = async (fn: string, userId = USER_1) =>
    (await run(userId, { token: tokenFor(userId), fn })).body.error;
  const token = async (userId = USER_1) => {
    const res = await as(userId, () =>
      renew(
        new NextRequest(`https://deplo.test/api/extensions/${pages}/token`, {
          method: "POST",
        }),
        params({ id: pages }),
      ),
    );
    return res.status === 403 ? (await res.json()).error : null;
  };
  const change = (set: Partial<typeof extensionInstallations.$inferInsert>) =>
    db
      .update(extensionInstallations)
      .set(set)
      .where(eq(extensionInstallations.id, pages));

  const denied = "Non hai il permesso di farlo.";
  assert.deepEqual(await said("pages.env", VIEWER), {
    code: "FORBIDDEN",
    message: denied,
  });

  await change({ pausedUntil: new Date(Date.now() + 60_000).toISOString() });
  assert.match((await said("pages.echo")).message, /^L'estensione è in pausa/);
  await change({ pausedUntil: null });

  await db.update(teams).set({ suspendedAt: nowIso() });
  assert.match((await said("pages.env")).message, /^Questo team è sospeso/);
  await db.update(teams).set({ terminateAfter: nowIso() });
  const closed = "Non sei membro di questo team";
  assert.equal((await said("pages.echo")).message, closed);
  assert.equal(await token(), closed);
  await db.update(teams).set({ suspendedAt: null, terminateAfter: null });
  assert.equal(await token(), null);

  await change({ status: "incompatible" });
  const off = /^L'estensione è spenta/;
  assert.match(await token(), off);
  assert.match((await said("pages.echo")).message, off);
});

test("nobody is told more than that they lack the permission before a token is signed", async () => {
  const locked = await install(
    pagesDepx({ "pages.env": "manage_env" }, "locked"),
  );
  const res = await as(VIEWER, () =>
    renew(
      new NextRequest(`https://deplo.test/api/extensions/${locked}/token`, {
        method: "POST",
      }),
      params({ id: locked }),
    ),
  );
  assert.deepEqual(await res.json(), {
    error: "You don't have permission to do this.",
  });
});

test("a token of another session, person or installation is refused as expired", async () => {
  const other = await install(pagesDepx({ "pages.echo": "view" }, "other"));
  for (const [userId, body, opts] of [
    [
      USER_1,
      { token: tokenFor(USER_1), fn: "pages.echo" },
      { sessionId: "sess_2" },
    ],
    [USER_1, { token: tokenFor(VIEWER), fn: "pages.echo" }, {}],
    [USER_1, { token: tokenFor(USER_1), fn: "pages.echo" }, { id: other }],
    [USER_1, { token: `${tokenFor(USER_1)}x`, fn: "pages.echo" }, {}],
    [USER_1, { fn: "pages.echo" }, {}],
  ] as const) {
    const r = await run(userId, body, opts);
    assert.equal(r.status, 401, JSON.stringify([body, opts]));
    assert.equal(r.body.error.code, "EXPIRED");
  }
  assert.equal((await decisions()).length, 0);
});

test("the token route signs for the active team only what the person may open", async () => {
  const issue = (userId: string, id = pages) =>
    as(userId, () =>
      renew(
        new NextRequest(`https://deplo.test/api/extensions/${id}/token`, {
          method: "POST",
        }),
        params({ id }),
      ),
    );
  const ok = await issue(USER_1);
  assert.equal(ok.status, 200);
  const { token, expiresAt } = await ok.json();
  const claims = verifyContextToken(token);
  assert.equal(claims?.installationId, pages);
  assert.equal(claims?.userId, USER_1);
  assert.equal(claims?.sessionId, SESSION);
  assert.equal(claims?.teamId, TEAM_A);
  assert.equal(claims?.expiresAt, expiresAt);
  assert.equal((await issue(USER_1, "ext_missing")).status, 403);

  const locked = await install(
    pagesDepx({ "pages.env": "manage_env" }, "locked"),
  );
  assert.equal((await issue(VIEWER, locked)).status, 403);
  assert.equal((await issue(USER_1, locked)).status, 200);
});

test("the sidebar lists a page only to who may click one of its functions", async () => {
  await install(pagesDepx({ "pages.env": "manage_env" }, "locked"));
  await install(pagesDepx({ "pages.own": "ext.own.own" }, "own"));
  const slugs = async (userId: string) =>
    (await as(userId, () => listExtensionPages("it"))).map((e) => e.slug);
  // "own" has only a function guarded by its own permission, which the owner's role holds.
  assert.deepEqual(await slugs(USER_1), ["locked", "own", "pages"]);
  assert.deepEqual(await slugs(VIEWER), ["pages"]);
  // It reads the member's own set: a role row deleted behind Deplo's back changes nothing until a role edit.
  await db
    .delete(teamRoleCapabilities)
    .where(eq(teamRoleCapabilities.capability, "ext.own.own"));
  assert.deepEqual(await slugs(USER_1), ["locked", "own", "pages"]);
  await db
    .delete(membershipCapabilities)
    .where(eq(membershipCapabilities.capability, "ext.own.own"));
  assert.deepEqual(await slugs(USER_1), ["locked", "pages"]);

  const [own] = await as(VIEWER, () => listExtensionPages("it"));
  assert.equal(
    own.iconUrl,
    `/api/extensions/${pages}/ui/1.0.0/static/icon.svg`,
  );
  // Italian where the package has it, English where it does not; a page with no icon takes the extension's.
  assert.deepEqual(own.pages, [
    {
      path: "/",
      title: "Pagine",
      href: "/extensions/pages",
      iconUrl: own.iconUrl,
    },
    {
      path: "/more",
      title: "More",
      href: "/extensions/pages/more",
      iconUrl: `/api/extensions/${pages}/ui/1.0.0/static/more.svg`,
    },
  ]);

  await db
    .update(instanceSettings)
    .set({ experimentalFeaturesEnabled: false })
    .where(eq(instanceSettings.id, "default"));
  assert.deepEqual(await slugs(USER_1), []);
});

const get = (path: string[], id = pages, version = "1.0.0", query = "") =>
  asset(
    new Request(`https://deplo.test/x${query}`),
    params({ id, path: path.length ? [version, ...path] : [] }),
  );

test("a page is painted in the panel's light or dark from its first frame", async () => {
  const of = async (query: string) =>
    /name="color-scheme" content="(\w+)"/.exec(
      await (await get([], pages, "1.0.0", query)).text(),
    )?.[1];
  assert.equal(await of("?mode=dark"), "dark");
  assert.equal(await of("?mode=light"), "light");
  assert.equal(await of(""), "light");
});

test("every page asset answers under the sandbox CSP", async () => {
  const html = await get([]);
  assert.equal(html.status, 200);
  assert.match(html.headers.get("content-type")!, /^text\/html/);
  const body = await html.text();
  const named = [...body.matchAll(/"\/api\/extensions\/[^"]+"/g)].map(([url]) =>
    url.slice(1, -1).split("/"),
  );
  assert.deepEqual(
    named.map((s) => [s[3], ...s.slice(6)]),
    [
      [pages, "dist", "style.css"],
      [pages, "dist", "index.mjs"],
    ],
  );
  for (const [, , , , , version, ...path] of named)
    assert.equal((await get(path, pages, version)).status, 200, version);
  // The panel's defaults come first, so the extension's own styles win.
  assert.ok(
    body.indexOf('href="/extension-ui/base.css"') <
      body.indexOf("/dist/style.css"),
  );
  for (const [, file] of body.matchAll(/href="(\/extension-ui\/[^"]+)"/g))
    assert.ok(existsSync(`public${file}`), file);
  for (const [path, type] of [
    [["dist", "index.mjs"], /^text\/javascript/],
    [["dist", "style.css"], /^text\/css/],
    [["static", "icon.svg"], /^image\/svg\+xml/],
  ] as const) {
    const res = await get([...path]);
    assert.equal(res.status, 200, path.join("/"));
    assert.match(res.headers.get("content-type")!, type);
    assert.equal(
      res.headers.get("cache-control"),
      "public, max-age=31536000, immutable",
    );
  }
  // The same version set up again: browsers must not keep the files they cached for good.
  await db
    .update(extensionInstallations)
    .set({ updatedAt: "2030-01-01T00:00:00.000Z" })
    .where(eq(extensionInstallations.id, pages));
  assert.notEqual(await (await get([])).text(), body);
  // The wrapper names the current version's files, so it is never kept.
  assert.equal(html.headers.get("cache-control"), "no-cache");
  // Another version's URL is never answered with these files.
  for (const version of ["0.9.0", "1.0.1", "", ".."])
    assert.equal(
      (await get(["dist", "index.mjs"], pages, version)).status,
      404,
      version,
    );
  assert.equal(
    (
      await asset(
        new Request(`https://deplo.test/x`),
        params({ id: pages, path: ["dist", "index.mjs"] }),
      )
    ).status,
    404,
  );
  // Mid-update the files on disk are already the next version's: neither URL gets them.
  const manifestFile = join(installationDir(pages), "manifest.json");
  const manifest = readFileSync(manifestFile, "utf8");
  writeFileSync(manifestFile, manifest.replace('"1.0.0"', '"1.1.0"'));
  try {
    for (const version of ["1.0.0", "1.1.0"])
      assert.equal(
        (await get(["dist", "index.mjs"], pages, version)).status,
        404,
        version,
      );
  } finally {
    writeFileSync(manifestFile, manifest);
  }
  for (const res of [
    html,
    await get(["dist", "index.mjs"]),
    await get(["x"]),
  ]) {
    const csp = res.headers.get("content-security-policy")!;
    assert.ok(csp.startsWith("sandbox allow-scripts;"), csp);
    for (const d of [
      "default-src 'none'",
      "connect-src 'none'",
      "frame-ancestors 'self'",
    ])
      assert.ok(csp.includes(d), d);
    assert.ok(!csp.includes("allow-same-origin"));
  }
});

test("nothing outside dist/ and static/ is served, however the path climbs", async () => {
  for (const path of [
    ["manifest.json"],
    ["worker", "index.mjs"],
    ["package.depx"],
    ["locales", "en.json"],
    ["dist"],
    ["dist", "..", "manifest.json"],
    ["dist", "../manifest.json"],
    ["dist", "..%2fmanifest.json"],
    ["static", ".."],
    ["static", ".hidden"],
    ["..", "..", "etc", "passwd"],
    ["dist", "index.mjs\0.css"],
    ["dist", "missing.mjs"],
  ])
    assert.equal((await get(path)).status, 404, path.join("/"));
  assert.equal((await get([], "../ext")).status, 404);
  // Written past the install checks: static/ serves only the types check 6 lets in.
  writeFileSync(join(installationDir(pages), "static/old.gif"), "GIF89a");
  assert.equal((await get(["static", "old.gif"])).status, 404);
  await db
    .update(instanceSettings)
    .set({ experimentalFeaturesEnabled: false })
    .where(eq(instanceSettings.id, "default"));
  assert.equal((await get(["dist", "index.mjs"])).status, 404);
});
