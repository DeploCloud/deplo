import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

import { PROVIDERS, providerFor, tokenHelpUrl } from "./providers/registry";
import { shouldAutoDeploy } from "../deploy/git-webhook";

const SECRET = "s3cr3t-webhook";
const hmac = (body: string) =>
  createHmac("sha256", SECRET).update(body).digest("hex");

const headers = (h: Record<string, string>) => new Headers(h);

const api = (id: "gitlab" | "bitbucket" | "gitea") => {
  const a = PROVIDERS[id].api;
  assert.ok(a, `${id} has an API`);
  return a;
};

test("gitlab: the shared token must match exactly", () => {
  const gl = api("gitlab");
  assert.equal(
    gl.verify(SECRET, headers({ "x-gitlab-token": SECRET }), ""),
    "ok",
  );
  assert.equal(
    gl.verify(SECRET, headers({ "x-gitlab-token": "nope" }), ""),
    "bad",
  );
  assert.equal(gl.verify(SECRET, headers({}), ""), "bad");
});

test("gitea: hex HMAC in its own header, or GitHub's prefixed one", () => {
  const gt = api("gitea");
  const body = '{"ref":"refs/heads/main"}';
  assert.equal(
    gt.verify(SECRET, headers({ "x-gitea-signature": hmac(body) }), body),
    "ok",
  );
  assert.equal(
    gt.verify(
      SECRET,
      headers({ "x-hub-signature-256": `sha256=${hmac(body)}` }),
      body,
    ),
    "ok",
  );
  assert.equal(
    gt.verify(SECRET, headers({ "x-gitea-signature": hmac("other") }), body),
    "bad",
  );
  assert.equal(gt.verify(SECRET, headers({}), body), "bad");
});

test("bitbucket: signed when a secret is set, refused when the signature is missing", () => {
  const bb = api("bitbucket");
  const body = '{"push":{}}';
  assert.equal(
    bb.verify(
      SECRET,
      headers({ "x-hub-signature": `sha256=${hmac(body)}` }),
      body,
    ),
    "ok",
  );
  assert.equal(
    bb.verify(SECRET, headers({ "x-hub-signature": "sha256=deadbeef" }), body),
    "bad",
  );
  assert.equal(bb.verify(SECRET, headers({}), body), "bad");
});

test("gitlab: a branch push carries its ref, files and newest message", () => {
  const [p] = api("gitlab").parsePush(
    headers({ "x-gitlab-event": "Push Hook" }),
    {
      ref: "refs/heads/main",
      after: "abc1234",
      project: { path_with_namespace: "acme/site" },
      user_username: "rita",
      commits: [
        { message: "first", added: ["a.ts"] },
        { message: "second line\nbody", modified: ["src/b.ts"] },
      ],
    },
  );
  assert.equal(p.repoFullName, "acme/site");
  assert.equal(p.author, "rita");
  assert.equal(p.commitMessage, "second line");
  assert.equal(p.event.refName, "main");
  assert.equal(p.event.isTag, false);
  assert.equal(p.event.deleted, false);
  assert.deepEqual([...p.event.changedPaths].sort(), ["a.ts", "src/b.ts"]);
});

test("gitlab: an all-zero after sha is a branch deletion", () => {
  const [p] = api("gitlab").parsePush(
    headers({ "x-gitlab-event": "Push Hook" }),
    {
      ref: "refs/heads/gone",
      after: "0000000000000000000000000000000000000000",
      project: { path_with_namespace: "acme/site" },
    },
  );
  assert.equal(p.event.deleted, true);
  assert.equal(
    shouldAutoDeploy(
      { branch: "gone", triggerType: "push", watchPaths: [] },
      p.event,
    ),
    false,
  );
});

test("gitlab: a push of more commits than it lists names no files", () => {
  const [p] = api("gitlab").parsePush(
    headers({ "x-gitlab-event": "Push Hook" }),
    {
      ref: "refs/heads/main",
      after: "abc",
      project: { path_with_namespace: "acme/site" },
      commits: [{ message: "x", modified: ["docs/readme.md"] }],
      total_commits_count: 21,
    },
  );
  assert.deepEqual(p.event.changedPaths, []);
});

test("every page of a long list is read, at the size each host hands out", async (t) => {
  const real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  const names = Array.from({ length: 130 }, (_, i) => `b${i}`);
  globalThis.fetch = (async (input: string | URL) => {
    const q = new URL(String(input)).searchParams;
    const asked = Number(
      q.get("limit") ?? q.get("per_page") ?? q.get("pagelen"),
    );
    const size = Math.min(asked, q.has("limit") ? 50 : 100);
    const from = (Number(q.get("page") ?? 1) - 1) * size;
    const rows = names.slice(from, from + size).map((name) => ({
      name,
      path: name,
      type: "blob",
      full_name: `acme/${name}`,
      updated_at: "",
    }));
    return Response.json(q.has("pagelen") ? { values: rows } : rows);
  }) as typeof fetch;
  const cred = (provider: "gitlab" | "bitbucket" | "gitea") => ({
    provider,
    baseUrl: "https://git.acme.com",
    username: "u",
    token: "t",
    allowPrivate: true,
  });
  for (const id of ["gitlab", "bitbucket", "gitea"] as const)
    assert.equal(
      (await api(id).listBranches(cred(id), "acme/site")).length,
      130,
      `${id} branches`,
    );
  assert.equal((await api("gitea").listRepos(cred("gitea"))).length, 130);
  assert.equal(
    (await api("gitlab").listTree(cred("gitlab"), "acme/site", "main")).length,
    130,
  );
});

test("gitlab: a tag push is flagged as a tag", () => {
  const [p] = api("gitlab").parsePush(
    headers({ "x-gitlab-event": "Tag Push Hook" }),
    {
      ref: "refs/tags/v2.0.0",
      after: "abc",
      project: { path_with_namespace: "acme/site" },
    },
  );
  assert.equal(p.event.isTag, true);
  assert.equal(p.event.refName, "v2.0.0");
});

test("gitlab: a non-push event yields nothing", () => {
  assert.deepEqual(
    api("gitlab").parsePush(headers({ "x-gitlab-event": "Issue Hook" }), {
      ref: "refs/heads/main",
      project: { path_with_namespace: "acme/site" },
    }),
    [],
  );
});

test("gitea: the GitHub-shaped payload parses like GitHub's", () => {
  const [p] = api("gitea").parsePush(headers({ "x-gitea-event": "push" }), {
    ref: "refs/heads/develop",
    repository: { full_name: "acme/api" },
    pusher: { username: "luca" },
    head_commit: { message: "fix: thing" },
    commits: [{ added: ["cmd/main.go"] }],
  });
  assert.equal(p.repoFullName, "acme/api");
  assert.equal(p.author, "luca");
  assert.equal(p.commitMessage, "fix: thing");
  assert.equal(p.event.refName, "develop");
  assert.deepEqual(p.event.changedPaths, ["cmd/main.go"]);
});

test("bitbucket: every moved ref becomes its own event", () => {
  const out = api("bitbucket").parsePush(
    headers({ "x-event-key": "repo:push" }),
    {
      repository: { full_name: "team/app" },
      actor: { nickname: "sam" },
      push: {
        changes: [
          {
            new: {
              type: "branch",
              name: "main",
              target: { message: "ship it" },
            },
          },
          { new: { type: "tag", name: "v1.0.0", target: { message: "tag" } } },
          { new: null, old: { name: "stale" } },
        ],
      },
    },
  );
  assert.equal(out.length, 3);
  assert.equal(out[0].event.refName, "main");
  assert.equal(out[0].event.isTag, false);
  assert.equal(out[0].commitMessage, "ship it");
  assert.equal(out[1].event.isTag, true);
  assert.equal(out[2].event.deleted, true);
  assert.equal(out[2].event.refName, "stale");
});

test("bitbucket: no file list means path filters fall open", () => {
  const [p] = api("bitbucket").parsePush(
    headers({ "x-event-key": "repo:push" }),
    {
      repository: { full_name: "team/app" },
      push: {
        changes: [{ new: { type: "branch", name: "main", target: {} } }],
      },
    },
  );
  assert.deepEqual(p.event.changedPaths, []);
  assert.equal(
    shouldAutoDeploy(
      { branch: "main", triggerType: "push", watchPaths: ["apps/**"] },
      p.event,
    ),
    true,
  );
});

test("bitbucket: a non-push event key yields nothing", () => {
  assert.deepEqual(
    api("bitbucket").parsePush(
      headers({ "x-event-key": "pullrequest:created" }),
      {
        repository: { full_name: "team/app" },
      },
    ),
    [],
  );
});

test("plain git carries credentials and nothing else", () => {
  assert.equal(PROVIDERS.git.api, null);
  assert.equal(providerFor("svn"), PROVIDERS.git);
});

test("the token help link resolves against a self-hosted base URL", () => {
  assert.equal(
    tokenHelpUrl("gitea", "https://git.acme.com/"),
    "https://git.acme.com/user/settings/applications",
  );
  assert.equal(
    tokenHelpUrl("bitbucket", "https://bitbucket.org"),
    "https://bitbucket.org/account/settings/app-passwords/",
  );
  assert.equal(tokenHelpUrl("git", "https://git.acme.com"), "");
});

test("an empty secret never verifies, whatever arrives", () => {
  const headers = (h: Record<string, string>) => new Headers(h);
  assert.equal(
    PROVIDERS.gitlab.api!.verify("", headers({ "x-gitlab-token": "" }), ""),
    "bad",
  );
  assert.equal(
    PROVIDERS.gitlab.api!.verify(
      "",
      headers({ "x-gitlab-token": "guess" }),
      "",
    ),
    "bad",
  );
  assert.equal(
    PROVIDERS.gitlab.api!.verify(
      "s3cret",
      headers({ "x-gitlab-token": "s3cret" }),
      "",
    ),
    "ok",
  );
});
