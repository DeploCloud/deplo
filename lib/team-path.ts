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

/** The path and query being opened, set by the proxy: a layout can't read them itself. */
export const PATH_HEADER = "x-deplo-path";

const PANEL = "http://panel";

/** Where sign-in may send a browser: a page of the panel on this address, else the home. */
export function safeNext(raw: string | null | undefined): string {
  if (!raw) return "/";
  // Read as the browser will read it, so "/\\host", "/.//host" and ".." are judged as what they become.
  const at = URL.canParse(raw, PANEL) ? new URL(raw, PANEL) : null;
  if (!at || at.origin !== PANEL || !raw.startsWith("/")) return "/";
  const { pathname } = at;
  const known =
    pathname === "/" ||
    pathname === "/oauth/consent" ||
    SECTIONS.has(firstSegment(pathname)) ||
    teamSlugFromPath(pathname);
  return known ? pathname + at.search + at.hash : "/";
}

const PUBLIC_PATHS = ["/login", "/setup", "/register", "/activate", "/moving"];

/** A page that opens with no sign-in. */
export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
}

/** The sign-in page, keeping the page to come back to. */
export function loginPath(here: string | null | undefined): string {
  const next = safeNext(here);
  return next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
}

function oauthRequest(params: URLSearchParams): boolean {
  return params.has("client_id") && params.has("sig");
}

/** Where the browser goes once signed in on `/login?search`. */
export function afterSignIn(search: string): string {
  const params = new URLSearchParams(search);
  if (!oauthRequest(params)) return safeNext(params.get("next"));
  // Just signed in: whatever asks for this page again would never end.
  if (params.get("prompt")?.split(" ").includes("consent"))
    params.set("prompt", "consent");
  else params.delete("prompt");
  params.delete("max_age");
  return `/api/auth/oauth2/authorize?${params}`;
}

/** Where `/login` sends someone already signed in; null to stay, for an app that asks them to sign in again. */
export function signedInLanding(here: string | null): string | null {
  const params = new URLSearchParams(here?.split("?").slice(1).join("?"));
  return oauthRequest(params) ? null : safeNext(params.get("next"));
}
