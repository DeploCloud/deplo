import { archiveExt } from "@/lib/deploy/upload-shared";

import type { WizardTemplate } from "./types";

export function parseRepo(url: string): {
  url: string;
  repo: string;
  provider: "github" | "gitlab" | "bitbucket" | "git";
} | null {
  const clean = url.trim().replace(/\.git$/, "");
  const typed = url.trim();
  const isUrl = /^https?:\/\//i.test(typed);
  const m = clean.match(
    /(github|gitlab|bitbucket)\.com[/:]([\w.-]+(?:\/[\w.-]+)+)/i,
  );
  const provider = /gitlab/i.test(clean)
    ? "gitlab"
    : /bitbucket/i.test(clean)
      ? "bitbucket"
      : /github/i.test(clean)
        ? "github"
        : "git";
  if (m) {
    const host = m[1].toLowerCase();
    // Only GitLab nests groups: elsewhere what follows the name is a page of the repository.
    const repo =
      host === "gitlab"
        ? m[2].split("/-/")[0]
        : m[2].split("/").slice(0, 2).join("/");
    return {
      url: isUrl ? repoAddress(typed, repo) : `https://${host}.com/${repo}`,
      repo,
      provider,
    };
  }
  if (/^[\w.-]+\/[\w.-]+$/.test(clean))
    return {
      url: `https://github.com/${clean}`,
      repo: clean,
      provider: "github",
    };
  if (/^https?:\/\/.+\/.+/i.test(clean)) {
    const repo = clean
      .replace(/^https?:\/\/[^/]+\//i, "")
      .split(/\/-\/|[?#]/)[0];
    return { url: repoAddress(typed, repo), repo, provider: "git" };
  }
  return null;
}

/** The typed address without the page, branch or tab a browser adds after the repository. */
function repoAddress(typed: string, repo: string): string {
  const path = typed.indexOf("/", "https://".length);
  const end = typed.indexOf(repo, path) + repo.length;
  return typed.slice(0, typed.startsWith(".git", end) ? end + 4 : end);
}

export function nameFromImage(ref: string): string {
  const path = ref.trim().split("@")[0];
  const lastSegment = path.split("/").pop() ?? "";
  return lastSegment.split(":")[0] ?? "";
}

const ACRONYMS = new Set(
  "ai api aws cd cdn ci cli cms crm css csv db dns gcp html http https id json jwt llm mcp ml os pdf pwa qa rss s3 sdk seo smtp sql ssh ssl sso tls ui url ux vpn xml".split(
    " ",
  ),
);

// "owner/fenix-ui" -> "Fenix UI". Only separators turn into spaces, so the slug stays the repo's.
export function nameFromRepo(repo: string): string {
  return (repo.split("/").pop() ?? "")
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) =>
      ACRONYMS.has(w.toLowerCase())
        ? w.toUpperCase()
        : /[A-Z]/.test(w)
          ? w
          : w[0].toUpperCase() + w.slice(1),
    )
    .join(" ");
}

export function nameFromArchive(filename: string): string {
  const ext = archiveExt(filename);
  return ext ? filename.slice(0, -ext.length) : filename;
}

export function templateTitle(t: WizardTemplate): string {
  return t.variantName ? `${t.name} · ${t.variantName}` : t.name;
}
