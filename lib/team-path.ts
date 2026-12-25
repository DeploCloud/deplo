export const TEAM_HEADER = "x-deplo-team";
export const ACTIVE_TEAM_COOKIE = "deplo_team";
export const ACTIVE_TEAM_TTL_SECONDS = 60 * 60 * 24 * 365;

/** A request named a team its caller cannot act in: a 403, never a fallback to another team. */
export class TeamUnavailableError extends Error {
  readonly status = 403;
  constructor(message: string) {
    super(message);
    this.name = "TeamUnavailableError";
  }
}

const FLAT_SEGMENTS = [
  "activate",
  "api",
  "engines",
  "install",
  "install-agent",
  "login",
  "migrations",
  "moving",
  "oauth",
  "register",
  "setup",
  "signup",
  "takeover",
  "uninstall",
  "welcome",
  "_next",
] as const;

const TEAM_SECTIONS = [
  "activity",
  "app-store",
  "apps",
  "deployments",
  "extensions",
  "logs",
  "members",
  "monitoring",
  "new",
  "projects",
  "servers",
  "settings",
  "storage",
  "templates",
  "variables",
] as const;

export const RESERVED_TEAM_SLUGS: ReadonlySet<string> = new Set<string>([
  ...FLAT_SEGMENTS,
  ...TEAM_SECTIONS,
]);

const SECTIONS = new Set<string>(TEAM_SECTIONS);

function firstSegment(pathname: string): string {
  return pathname.split(/[?#]/)[0].split("/")[1] ?? "";
}

export function teamSlugFromPath(pathname: string): string | null {
  const seg = firstSegment(pathname);
  if (!seg || seg.includes(".") || RESERVED_TEAM_SLUGS.has(seg)) return null;
  return seg;
}

function takesTeam(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  const seg = firstSegment(path);
  if (!seg) return true;
  if (!SECTIONS.has(seg)) return false;
  const last = path.split(/[?#]/)[0].split("/").pop() ?? "";
  return !last.includes(".");
}

export function withTeam(
  path: string,
  slug: string | null | undefined,
): string {
  if (!slug || !takesTeam(path)) return path;
  const bare = path === "/" || path.startsWith("/?") || path.startsWith("/#");
  return `/${slug}${bare ? path.slice(1) : path}`;
}

export function pickActiveTeam<T extends { id: string; slug: string }>(
  teams: readonly T[],
  fromUrl: string | null | undefined,
  fromCookie: string | null | undefined,
): T {
  const named = (value: string | null | undefined) =>
    value ? teams.find((t) => t.id === value || t.slug === value) : undefined;
  // The cookie only remembers a choice and may outlive a membership; a team the request names must be the caller's.
  if (fromUrl && !named(fromUrl))
    throw new TeamUnavailableError(
      `You are not a member of team "${fromUrl}". Ask an admin of that team to add you.`,
    );
  return named(fromUrl) ?? named(fromCookie) ?? teams[0];
}

export function pickTeamSlug(name: string, taken: Iterable<string>): string {
  const base =
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "team";
  const used = new Set<string>([...RESERVED_TEAM_SLUGS, ...taken]);
  let slug = base;
  for (let i = 2; used.has(slug); i++) slug = `${base}-${i}`;
  return slug;
}

export function flatPath(pathname: string): string {
  const slug = teamSlugFromPath(pathname);
  if (!slug) return pathname;
  return pathname.slice(slug.length + 1) || "/";
}

// A deploy button lands a signed-out visitor on /new, and signing in has to bring them back.
const NEW_APP_PATH = /^\/(?:[a-z0-9-]+\/)?new(?:\?[^#\\]*)?$/;

export function isNewAppPath(path: string): boolean {
  return NEW_APP_PATH.test(path);
}

// Where a login link was going before its person owed a sign-in step: a team, or one of its Apps.
const LINK_TARGET = /^\/[a-z0-9-]+(?:\/apps\/[a-z0-9-]+)?(?:\?link=switched)?$/;

export function safeNext(raw: string | null | undefined): string {
  if (!raw) return "/";
  if (/^\/invite\/[A-Za-z0-9_-]+$/.test(raw)) return raw;
  if (/^\/oauth\/consent\?/.test(raw)) return raw;
  if (isNewAppPath(raw)) return raw;
  if (LINK_TARGET.test(raw) && teamSlugFromPath(raw)) return raw;
  return "/";
}
