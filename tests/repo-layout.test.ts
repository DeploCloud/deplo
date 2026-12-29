import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Where a file goes: AGENTS.md → "Repository layout". Tracked + untracked, never ignored.
const TREE = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], {
  encoding: "utf8",
})
  .split("\n")
  .filter(Boolean);

// The entries right under `dir`; folders only when `foldersOnly`.
const entries = (dir: string, foldersOnly = false) => [
  ...new Set(
    TREE.filter((f) => f.startsWith(dir))
      .map((f) => f.slice(dir.length).split("/"))
      .filter((parts) => !foldersOnly || parts.length > 1)
      .map((parts) => parts[0]),
  ),
];

// Only what a tool, GitHub or a public URL needs at the root.
const ROOT: Record<string, string> = {
  ".dockerignore": "docker build",
  ".env.example": "the boot variables, by convention",
  ".git-blame-ignore-revs": "GitHub reads it only here",
  ".githooks": "core.hooksPath (package.json prepare)",
  ".github": "GitHub",
  ".gitignore": "git",
  ".prettierignore": "prettier",
  ".prettierrc.json": "prettier",
  "AGENTS.md": "agents read it at the root",
  "CLAUDE.md": "agents read it at the root",
  Dockerfile: "docker build and docker-image.yml",
  LICENSE: "GitHub detects the license only here",
  "README.md": "GitHub",
  app: "Next.js",
  "bun.lock": "bun",
  components: "the UI",
  "components.json": "shadcn",
  "docker-compose.yml":
    "builds from the Dockerfile beside it; the install docs cite it",
  "drizzle.config.ts": "drizzle-kit",
  "eslint.config.mjs": "eslint",
  "install-agent.sh": "kept beside install.sh",
  "install.sh": "deplo.build/install.sh fetches raw main/install.sh",
  "instrumentation.ts": "Next.js reads it only here",
  lib: "the code",
  "next.config.ts": "Next.js",
  "package.json": "bun",
  "postcss.config.mjs": "Tailwind",
  "proxy.ts": "Next.js reads it only here",
  public: "Next.js static files",
  scripts: "commands package.json, CI or a doc runs",
  tests: "repo-wide guard tests",
  "tsconfig.json": "tsc",
  "uninstall.sh": "deplo.build/uninstall.sh fetches raw main/uninstall.sh",
};

test("the root holds only what has to live there", () => {
  const extra = entries("").filter((name) => !(name in ROOT));
  assert.deepEqual(
    extra,
    [],
    "move it into a folder (AGENTS.md → Repository layout), or add it to ROOT with the tool that needs it",
  );
});

// Route groups don't change a URL, so a new section goes into one of them.
const APP_FLAT = [
  ".well-known",
  "activate",
  "api",
  "moving",
  "oauth",
  "register",
  "setup",
  "takeover",
  "welcome",
];

test("app/ is route groups plus a fixed set of flat routes", () => {
  const extra = entries("app/", true).filter(
    (n) => !/^\(.+\)$/.test(n) && !APP_FLAT.includes(n),
  );
  assert.deepEqual(
    extra,
    [],
    "put the route in a group: (dashboard), (focus), (instance), (auth), (legacy) or (scripts)",
  );
});

// A ratchet: these predate the rule. The list only shrinks.
const LOOSE_LIB = [
  "activity-filter.test.ts",
  "activity-filter.ts",
  "activity-types.ts",
  "agent-reachability.ts",
  "alerts.test.ts",
  "alerts.ts",
  "avatar.ts",
  "breadcrumb-model.test.ts",
  "breadcrumb-model.ts",
  "capabilities.ts",
  "clipboard.test.ts",
  "clipboard.ts",
  "crypto.test.ts",
  "crypto.ts",
  "data-dir.ts",
  "docs.ts",
  "env-file.test.ts",
  "env-file.ts",
  "frameworks.test.ts",
  "frameworks.ts",
  "graphql-client.test.ts",
  "graphql-client.ts",
  "graphql-vars.test.ts",
  "graphql-vars.ts",
  "host-address.test.ts",
  "host-address.ts",
  "ids.ts",
  "legacy-redirect.test.ts",
  "legacy-redirect.ts",
  "links.ts",
  "match-query.test.ts",
  "match-query.ts",
  "membership-shared.test.ts",
  "membership-shared.ts",
  "membership.ts",
  "nav.ts",
  "outbound-url.test.ts",
  "outbound-url.ts",
  "overview-links.test.ts",
  "overview-links.ts",
  "passkey-policy.ts",
  "password-policy.test.ts",
  "password-policy.ts",
  "public-url.test.ts",
  "public-url.ts",
  "pwned-password.test.ts",
  "pwned-password.ts",
  "request-cache.test.ts",
  "request-cache.ts",
  "result.ts",
  "schedule.test.ts",
  "schedule.ts",
  "security.test.ts",
  "security.ts",
  "server-connection.ts",
  "stale-sweep.test.ts",
  "stale-sweep.ts",
  "team-path.test.ts",
  "team-path.ts",
  "token-presets.test.ts",
  "token-presets.ts",
  "use-graphql.ts",
  "username.test.ts",
  "username.ts",
  "utils.test.ts",
  "utils.ts",
  "version.test.ts",
  "version.ts",
  "yaml.test.ts",
  "yaml.ts",
];

test("no new file lands loose in lib/", () => {
  const loose = TREE.filter((f) => /^lib\/[^/]+$/.test(f)).map((f) =>
    f.slice(4),
  );
  assert.deepEqual(
    loose.filter((n) => !LOOSE_LIB.includes(n)),
    [],
    "put it in the lib/<domain>/ folder it belongs to",
  );
  assert.deepEqual(
    LOOSE_LIB.filter((n) => !loose.includes(n)),
    [],
    "it moved or went: take it off LOOSE_LIB",
  );
});

test("every script in scripts/ is run by something", () => {
  const callers = TREE.filter(
    (f) =>
      f === "package.json" ||
      f === "Dockerfile" ||
      f === "AGENTS.md" ||
      /^\.github\/.+\.(ya?ml|md)$/.test(f) ||
      // An installer part is run by the installer that includes it.
      f.startsWith("scripts/install/"),
  )
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
  const unused = TREE.filter((f) => f.startsWith("scripts/")).filter(
    (f) => !callers.includes(f),
  );
  assert.deepEqual(
    unused,
    [],
    "name it in package.json, CI or a doc, or keep a one-off in the ignored .scratch/",
  );
});
