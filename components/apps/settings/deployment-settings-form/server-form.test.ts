import { test } from "node:test";
import assert from "node:assert/strict";

import type { BuildConfig } from "@/lib/types/build";
import { rebaseForm, serverForm, sourceInput } from "./server-form";

const build: BuildConfig = {
  buildMethod: "railpack",
  methodAuto: true,
  methodSettings: {},
  rootDirectory: "./",
  includeFilesOutsideRoot: false,
  skipUnchangedDeployments: false,
  buildCache: true,
  buildCacheClearPending: false,
  installCommand: null,
  buildCommand: null,
  outputDirectory: null,
  startCommand: null,
  runtimeVersion: "",
  port: 3000,
};
const image = (dockerImage: string, over: Partial<BuildConfig> = {}) =>
  serverForm({
    build: { ...build, ...over },
    frameworkOverride: null,
    source: "docker-image",
    repo: null,
    dockerImage,
    compose: null,
  });

test("a teammate's port is not undone by saving a start command typed before it", () => {
  const before = image("nginx:1");
  const mine = {
    ...before,
    build: { ...before.build, startCommand: "node server.js" },
  };
  const next = rebaseForm(
    mine,
    before,
    image("nginx:2", { port: 8080 }),
    false,
  );
  assert.equal(next.build.startCommand, "node server.js");
  assert.equal(next.build.port, 8080);
  assert.equal(next.dockerImage, "nginx:2");
});

test("a source being edited is kept whole", () => {
  const before = image("nginx:1");
  const next = rebaseForm(
    { ...before, dockerImage: "caddy:2" },
    before,
    image("nginx:2"),
    true,
  );
  assert.equal(next.dockerImage, "caddy:2");
});

test("a method picked by hand survives a deploy that resolved another", () => {
  const before = image("nginx:1");
  const mine = { ...before, build: { ...before.build, methodAuto: false } };
  const next = rebaseForm(
    mine,
    before,
    image("nginx:1", { buildMethod: "dockerfile" }),
    false,
  );
  assert.deepEqual(
    [next.build.methodAuto, next.build.buildMethod],
    [false, "railpack"],
  );
});

test("going back to the archive uploaded before is written like any other source", () => {
  const input = sourceInput({ ...image("nginx:1"), source: "upload" });
  assert.deepEqual(
    [input.source, input.repo, input.dockerImage, input.compose],
    ["UPLOAD", null, null, undefined],
  );
});

test("a repository page copied from the browser is saved as its repository", () => {
  const form = image("nginx:1");
  const git = (url: string) =>
    sourceInput({
      ...form,
      source: "git",
      gitValue: { ...form.gitValue, url, repo: url },
    }).repo;
  const page = git("https://github.com/acme/app/tree/dev");
  assert.deepEqual(
    [page?.url, page?.repo],
    ["https://github.com/acme/app", "acme/app"],
  );
  const ssh = "git@github.com:acme/app.git";
  assert.equal(git(ssh)?.url, ssh);
});
