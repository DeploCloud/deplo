import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { formatDistanceToNowStrict } from "date-fns";
import prettyBytes from "pretty-bytes";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return "";
  return prettyBytes(Math.max(0, bytes), { binary: true });
}

/** A size the way a computer shows it to anyone: steps of 1024, KB/MB/GB, one decimal at most. */
export function friendlyBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = Math.max(0, bytes);
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : Math.round(v * 10) / 10} ${units[i]}`;
}

export function timeAgo(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return "";
  return formatDistanceToNowStrict(date, { addSuffix: true });
}

export function sinceShort(input: Date | string | number): string {
  return timeAgoShort(input).replace(/\sago$/, "");
}

export function timeAgoShort(input: Date | string | number): string {
  return timeAgo(input).replace(
    /(\d+)\s(second|minute|hour|day|week|month|year)s?/,
    (_, n: string, unit: string) => n + SHORT_UNITS[unit],
  );
}

const SHORT_UNITS: Record<string, string> = {
  second: "s",
  minute: "m",
  hour: "h",
  day: "d",
  week: "w",
  month: "mo",
  year: "y",
};

export function formatDateTime(input: Date | string | number): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// UTC on purpose: a locale-aware format never matches between SSR and hydration.
export function formatClockTime(ts: string, withMillis = false): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const hms = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  return withMillis ? `${hms}.${pad(d.getUTCMilliseconds(), 3)}` : hms;
}

export function formatBuildDuration(ms: number | null): string {
  if (ms == null) return "";
  const total = Math.max(0, Math.floor(ms));
  if (total < 1_000) return `${total}ms`;
  const s = Math.floor(total / 1_000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function errorMessage(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

/** What went wrong, as text, whatever was thrown. */
export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function titleCase(input: string): string {
  return input.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function truncate(str: string, max: number): string {
  if (str.length <= max) return str;
  return str.slice(0, max).trimEnd() + "…";
}

export function serverLabel(server: { name: string }): string {
  return server.name;
}

// Not read off the provider adapters: this module is client-imported and they pull in node:crypto.
const COMMIT_PATH: Record<string, string> = {
  github: "/commit/",
  gitea: "/commit/",
  gitlab: "/-/commit/",
  bitbucket: "/commits/",
};

type RepoRef = {
  provider?: string | null;
  repo?: string | null;
  url?: string | null;
};

export function repoWebUrl(repo: RepoRef | null | undefined): string | null {
  if (!repo) return null;
  const slug = githubRepoSlug(repo);
  if (slug) return `https://github.com/${slug}`;
  const base = repo.url
    ?.trim()
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");
  return base && /^https?:\/\//i.test(base) ? base : null;
}

export function repoCommitUrl(
  repo: RepoRef | null | undefined,
  sha: string | null | undefined,
): string | null {
  const commit = sha?.trim();
  const base = repoWebUrl(repo);
  if (!repo || !commit || !base) return null;
  const path = githubRepoSlug(repo)
    ? "/commit/"
    : COMMIT_PATH[repo.provider ?? ""];
  return path ? `${base}${path}${commit}` : null;
}

export function githubPullRequestUrl(
  repo:
    | { provider?: string | null; repo?: string | null; url?: string | null }
    | null
    | undefined,
  prNumber: number | null | undefined,
): string | null {
  if (!repo || !prNumber) return null;
  const slug = githubRepoSlug(repo);
  return slug ? `https://github.com/${slug}/pull/${prNumber}` : null;
}

const PROFILE_ORIGIN: Record<string, string | null> = {
  github: "https://github.com",
  bitbucket: "https://bitbucket.org",
  gitlab: null,
  gitea: null,
};

export function gitProfileUrl(
  provider: string | null | undefined,
  login: string | null | undefined,
  repoUrl?: string | null,
): string | null {
  const name = login?.trim().replace(/^@/, "");
  if (!provider || !name || !/^[\w.-]+$/.test(name)) return null;
  if (!(provider in PROFILE_ORIGIN)) return null;
  if (name.toLowerCase() === provider) return null;
  let origin = PROFILE_ORIGIN[provider];
  if (!origin) {
    try {
      const u = new URL(repoUrl?.trim() ?? "");
      origin = /^https?:$/.test(u.protocol) ? u.origin : null;
    } catch {
      return null;
    }
  }
  return origin ? `${origin}/${name}` : null;
}

function githubRepoSlug(repo: {
  provider?: string | null;
  repo?: string | null;
  url?: string | null;
}): string | null {
  const clean = (s: string) =>
    s
      .trim()
      .replace(/\.git$/i, "")
      .replace(/^\/+|\/+$/g, "");
  if (repo.provider === "github" && repo.repo?.trim()) return clean(repo.repo);
  const m = repo.url
    ?.trim()
    .match(/github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?\/?$/i);
  return m ? clean(m[1]) : null;
}

type StackShape = {
  source: string;
  compose: string | null;
  repo: unknown | null;
  dockerImage: string | null;
};

// A stack whose YAML Deplo keeps as it was written: pasted, from a template or an import.
export function usesPastedCompose(project: StackShape): boolean {
  const hasCompose = Boolean(project.compose && project.compose.trim());
  return (
    project.source === "compose" ||
    (project.source !== "upload" &&
      hasCompose &&
      !project.repo &&
      !project.dockerImage)
  );
}

// Also a git or upload app whose last deploy ran the compose file its source carries.
export function usesComposeStack(project: StackShape): boolean {
  const hasCompose = Boolean(project.compose && project.compose.trim());
  return usesPastedCompose(project) || (hasCompose && !project.dockerImage);
}

export function appBuildsItsOwnImage(project: {
  source: string;
  compose: string | null;
  repo: unknown | null;
  dockerImage: string | null;
}): boolean {
  // A git or upload app that deploys its own compose file still builds from its source.
  if (usesPastedCompose(project)) return false;
  return (
    project.source === "github" ||
    project.source === "git" ||
    project.source === "upload"
  );
}

export function appTypeLabel(app: {
  source: string;
  compose: string | null;
  repo: unknown | null;
  dockerImage: string | null;
}): "composeApp" | "application" {
  return usesComposeStack(app) ? "composeApp" : "application";
}

export function pickerInstallationId(
  initial: { installationId?: string | null } | undefined,
  installations: { id: string }[],
): string {
  if (!initial) return installations[0]?.id ?? "";
  return installations.some((i) => i.id === initial.installationId)
    ? initial.installationId!
    : "";
}

export function repoCredentialMissing(app: {
  source: string;
  repo: { installationId?: string | null; connectionId?: string | null } | null;
}): boolean {
  return (
    app.source === "github" &&
    !!app.repo &&
    !app.repo.installationId &&
    !app.repo.connectionId
  );
}

export function hostVolumeName(slug: string, name: string): string {
  return `deplo-${slug}-${name}`;
}

export function isHexColor(input: string): boolean {
  return /^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(input.trim());
}

export function normalizeHexColor(input: string): string {
  const raw = input.trim().replace(/^#/, "").toLowerCase();
  if (!/^(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(raw)) {
    throw new Error("Enter a valid hex colour, e.g. #3b82f6.");
  }
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  return `#${full}`;
}

export function readableTextColor(hex: string): "#000000" | "#ffffff" {
  const raw = hex.trim().replace(/^#/, "").toLowerCase();
  const full = /^[0-9a-f]{3}$/.test(raw)
    ? raw
        .split("")
        .map((c) => c + c)
        .join("")
    : raw;
  if (!/^[0-9a-f]{6}$/.test(full)) return "#000000";
  const n = parseInt(full, 16);
  const channels = [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const lum =
    0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  return lum > 0.179 ? "#000000" : "#ffffff";
}

// A folder or Project card washed in its own colour.
export function tintedCardStyle(color: string | null | undefined) {
  return color
    ? {
        backgroundColor: `color-mix(in srgb, ${color} 10%, var(--background))`,
        borderColor: `color-mix(in srgb, ${color} 25%, var(--background))`,
      }
    : undefined;
}

export async function mapLimit<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      await fn(items[next++]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
}

// 32 letters, masked not moduloed: 256 is a whole number of alphabets, so no
// character comes up more often than another.
export function shortId(length = 8): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let out = "";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] & 31];
  return out;
}

export function safeReturnPath(raw: string | null | undefined): string | null {
  const p = raw?.trim();
  if (!p || !p.startsWith("/")) return null;
  if (p.startsWith("//") || p.startsWith("/\\")) return null;
  if (p.startsWith("/api/")) return null;
  return p;
}
