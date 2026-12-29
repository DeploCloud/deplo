import { test } from "node:test";
import assert from "node:assert/strict";

import { nameFromRepo, parseRepo } from "./source-hints";

// The same rule createApp derives the slug (and so the container name) with.
const slug = (name: string) =>
  name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

test("a repo name reads as a title, and its slug does not move", () => {
  for (const [repo, name] of [
    ["acme/fenix-ui", "Fenix UI"],
    ["coffee-shop", "Coffee Shop"],
    ["acme/my_api-server", "My API Server"],
    ["media-NWEU-1", "Media NWEU 1"],
    ["BackupMyPC", "BackupMyPC"],
    ["next.js-starter", "Next.js Starter"],
    ["--s3-backup--", "S3 Backup"],
    ["group/sub/web-eur1", "Web Eur1"],
  ]) {
    assert.equal(nameFromRepo(repo), name, repo);
    assert.equal(slug(name), slug(repo.split("/").pop()!), repo);
  }
});

test("an address typed without https keeps its own host", () => {
  for (const [typed, url, repo] of [
    ["acme/site", "https://github.com/acme/site", "acme/site"],
    ["github.com/acme/site", "https://github.com/acme/site", "acme/site"],
    ["gitlab.com/acme/site", "https://gitlab.com/acme/site", "acme/site"],
    [
      "git@gitlab.com:acme/web/site.git",
      "https://gitlab.com/acme/web/site",
      "acme/web/site",
    ],
    [
      "https://gitlab.com/acme/web/site.git",
      "https://gitlab.com/acme/web/site.git",
      "acme/web/site",
    ],
    [
      "https://git.example.com/acme/site.git",
      "https://git.example.com/acme/site.git",
      "acme/site",
    ],
    ["https://site.example.com/site", "https://site.example.com/site", "site"],
  ]) {
    const parsed = parseRepo(typed);
    assert.deepEqual([parsed?.url, parsed?.repo], [url, repo], typed);
  }
});

test("a page copied from the browser is cloned from its repository", () => {
  for (const [typed, url, repo] of [
    [
      "https://github.com/acme/app/tree/dev",
      "https://github.com/acme/app",
      "acme/app",
    ],
    [
      "https://github.com/acme/app?tab=readme-ov-file",
      "https://github.com/acme/app",
      "acme/app",
    ],
    [
      "https://gitlab.com/acme/web/site/-/tree/main",
      "https://gitlab.com/acme/web/site",
      "acme/web/site",
    ],
    [
      "https://git.example.com/acme/site/-/blob/main/README.md",
      "https://git.example.com/acme/site",
      "acme/site",
    ],
  ]) {
    const parsed = parseRepo(typed);
    assert.deepEqual([parsed?.url, parsed?.repo], [url, repo], typed);
  }
});
