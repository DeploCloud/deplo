import "server-only";

import { readFile } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";

import { type Manifest, readAction } from "@deplocloud/sdk/manifest";
import type { ErrorCode } from "@deplocloud/sdk/ui";
import { and, eq } from "drizzle-orm";

import { currentSessionId, getCurrentUser } from "../../auth/current-user";
import { staffNeedsTwoFactor } from "../../auth/staff-two-factor";
import { getDb } from "../../db/client";
import { memberships } from "../../db/schema/control-plane/access-control";
import { users } from "../../db/schema/control-plane/identity";
import { extensionInstallations } from "../../db/schema/control-plane/extensions";
import { workerHealth, type WorkerHealth } from "../../extensions/breaker";
import {
  signContextToken,
  verifyContextToken,
} from "../../extensions/context-token";
import { assetUrl, installationDir } from "../../extensions/files";
import { extensionMessages, pageText } from "../../extensions/locales";
import {
  functionPermissionProblem,
  type FunctionPerson,
} from "../../extensions/judge/function-permission";
import { profileInstallation } from "../../extensions/judge/installation";
import type { Toast } from "../../extensions/host/executor-own";
import { clickRefusal, runWorker } from "../../extensions/worker-run";
import { currentLocale } from "../../i18n/request-locale";
import { UserError, userError } from "../../i18n/user-error";
import {
  isInstanceAdmin,
  memberExtensionGrants,
  userInstanceGrants,
  memberHoldsTeamWide,
  membershipFor,
  requireActiveTeamId,
  storedInstanceAdmin,
} from "../../membership";
import { cache } from "../../request-cache";
import { betaFeatureOn } from "../beta-features/settings";
import { isOriginProfile } from "../origin/profile";
import { ensureTeamRoles } from "../roles/builtin-roles";

type Row = typeof extensionInstallations.$inferSelect;

export interface ExtensionPageLink {
  path: string;
  title: string;
  // Flat, /extensions/<slug> for the page at "/": under the team, or as it is in the instance area.
  href: string;
  // Its own, else the extension's.
  iconUrl: string | null;
}

export interface ExtensionPages {
  installationId: string;
  slug: string;
  name: string;
  iconUrl: string | null;
  pages: ExtensionPageLink[];
  // The extension of the profile this Deplo runs with.
  profile?: boolean;
}

export interface ExtensionPageView extends ExtensionPages {
  page: ExtensionPageLink;
  frameUrl: string;
  messages: Record<string, string>;
  worker: WorkerHealth | null;
  isAdmin: boolean;
}

/** Where a page lives: in a team, or outside every one of them. */
export type PageArea = "team" | "instance";

const manifestOf = (row: Row) => row.manifest as Manifest;
const pagesIn = (row: Row, area: PageArea) =>
  (manifestOf(row).ui?.pages ?? []).filter((p) => (p.area ?? "team") === area);
export const uiBase = (installationId: string) =>
  `/api/extensions/${installationId}/ui`;
const pageHref = (slug: string, path: string) =>
  `/extensions/${slug}${path === "/" ? "" : path}`;

const activeInstallations = cache(async (): Promise<Row[]> =>
  (await betaFeatureOn("extensions"))
    ? getDb()
        .select()
        .from(extensionInstallations)
        .where(eq(extensionInstallations.status, "active"))
        .orderBy(extensionInstallations.slug)
    : [],
);

/** The active installations, and the person who looks, as filter 3 reads them; null when nobody may see one. */
export const extensionViewer = cache(
  async (): Promise<{
    userId: string;
    teamId: string;
    person: FunctionPerson;
    rows: Row[];
  } | null> => {
    if (!(await betaFeatureOn("extensions"))) return null;
    const user = await getCurrentUser();
    if (!user) return null;
    const teamId = await requireActiveTeamId();
    const member = await membershipFor(user.id, teamId);
    if (!member) return null;
    // A team that never opened Members or Roles adopts its built-in roles here, and with them their function permissions.
    const [own] = await getDb()
      .select({ roleId: memberships.roleId })
      .from(memberships)
      .where(eq(memberships.id, member.id));
    if (own && !own.roleId) await ensureTeamRoles(getDb(), teamId);
    const person: FunctionPerson = {
      capabilities: member.capabilities,
      extensionPermissions: [
        ...(await memberExtensionGrants(user.id, teamId)),
        ...(await userInstanceGrants(user.id)),
      ],
      wholeTeam: await memberHoldsTeamWide(user.id, teamId, "view"),
      instanceAdmin: await storedInstanceAdmin(user.id),
      needsTwoFactor: await staffNeedsTwoFactor(user.id),
    };
    const rows = await activeInstallations();
    return { userId: user.id, teamId, person, rows };
  },
);

/** Whether the person may click at least one of its functions: what makes an extension visible to them. */
export const mayClickSome = (m: Manifest, person: FunctionPerson): boolean =>
  Object.values(m.actions ?? {}).some(
    (p) => functionPermissionProblem(readAction(p), person, m) === null,
  );

const clickableInstallations = cache(async (): Promise<Row[]> => {
  const viewer = await extensionViewer();
  return (viewer?.rows ?? []).filter((r) =>
    mayClickSome(manifestOf(r), viewer!.person),
  );
});

const visibleInstallations = async (): Promise<Row[]> =>
  (await clickableInstallations()).filter((r) => pagesIn(r, "team").length > 0);

// Asks for no team: whoever holds one of the extension's own `instance` permissions, or the instance admin.
const instanceInstallations = cache(async (): Promise<Row[]> => {
  const rows = (await activeInstallations()).filter(
    (r) => pagesIn(r, "instance").length > 0,
  );
  const user = rows.length ? await getCurrentUser() : null;
  if (!user) return [];
  if (await storedInstanceAdmin(user.id)) return rows;
  const held = await userInstanceGrants(user.id);
  return rows.filter((r) =>
    manifestOf(r).user_permissions?.some(
      (p) =>
        p.reach === "instance" &&
        p.name.startsWith(`ext.${r.slug}.`) &&
        held.includes(p.name),
    ),
  );
});

/** What a person settles before the instance area opens to them: no team's gates run there. */
export const instanceAreaLock = cache(
  async (userId: string): Promise<"password" | "twoFactor" | null> => {
    const [row] = await getDb()
      .select({ mustChangePassword: users.mustChangePassword })
      .from(users)
      .where(eq(users.id, userId));
    if (row?.mustChangePassword) return "password";
    return (await staffNeedsTwoFactor(userId)) ? "twoFactor" : null;
  },
);

const openInstanceInstallations = async (): Promise<Row[]> => {
  const user = await getCurrentUser();
  return user && !(await instanceAreaLock(user.id))
    ? instanceInstallations()
    : [];
};

export function pagesOf(
  row: Row,
  messages: Record<string, string>,
  area: PageArea = "team",
): ExtensionPages {
  const m = manifestOf(row);
  const icon = (path = m.ui?.icon) =>
    path ? assetUrl(row.id, m.version, path) : null;
  return {
    installationId: row.id,
    slug: row.slug,
    name: messages.name ?? m.name,
    iconUrl: icon(),
    pages: pagesIn(row, area).map((p) => ({
      path: p.path,
      title: pageText(messages, p),
      href: pageHref(row.slug, p.path),
      iconUrl: icon(p.icon),
    })),
  };
}

/** The extension pages the active team's sidebar lists for this person, in `lang`. */
export async function listExtensionPages(
  lang: string,
): Promise<ExtensionPages[]> {
  return Promise.all(
    (await visibleInstallations()).map(async (row) =>
      pagesOf(row, await extensionMessages(row.id, lang)),
    ),
  );
}

/** The pages of the instance area this person may open, in `lang`. */
export async function listInstancePages(
  lang: string,
): Promise<ExtensionPages[]> {
  return Promise.all(
    (await instanceInstallations()).map(async (row) => ({
      ...pagesOf(row, await extensionMessages(row.id, lang), "instance"),
      profile: (await isOriginProfile()) && !!(await profileInstallation(row)),
    })),
  );
}

/** Where the staff of a Deplo with Origin land: the first instance page of the profile's extension, or null for everyone else. */
export async function instanceHome(): Promise<string | null> {
  if (!(await isOriginProfile())) return null;
  for (const row of await instanceInstallations())
    if (await profileInstallation(row))
      return pageHref(row.slug, pagesIn(row, "instance")[0].path);
  return null;
}

/** One page of an extension the person may open, with what its Shell needs; null when they may not. */
export const getExtensionPage = async (
  slug: string,
  path: string,
  lang: string,
) => pageView(await visibleInstallations(), "team", slug, path, lang);

/** The same for a page of the instance area, with no team asked. */
export const getInstancePage = async (
  slug: string,
  path: string,
  lang: string,
) => pageView(await openInstanceInstallations(), "instance", slug, path, lang);

async function pageView(
  rows: Row[],
  area: PageArea,
  slug: string,
  path: string,
  lang: string,
): Promise<ExtensionPageView | null> {
  const row = rows.find((r) => r.slug === slug);
  if (!row) return null;
  const messages = await extensionMessages(row.id, lang);
  const pages = pagesOf(row, messages, area);
  const page = pages.pages.find((p) => p.path === path);
  if (!page) return null;
  const [health, isAdmin] = await Promise.all([
    manifestOf(row).worker ? workerHealth([row]) : null,
    isInstanceAdmin(),
  ]);
  return {
    ...pages,
    page,
    // The page's path rides the fragment: the SDK's page reads it, the server never sees it.
    frameUrl: `${uiBase(row.id)}#${path}`,
    messages,
    worker: health?.get(row.id) ?? null,
    isAdmin,
  };
}

/** A fresh Extension Context Token for an installation the person may open, in the active team or in none. */
export async function issueContextToken(
  installationId: string,
  area: PageArea = "team",
): Promise<{ token: string; expiresAt: number } | null> {
  const user = await getCurrentUser();
  const sessionId = await currentSessionId();
  if (!user || !sessionId) return null;
  const rows =
    area === "instance"
      ? await openInstanceInstallations()
      : await clickableInstallations();
  const row = rows.find((r) => r.id === installationId);
  if (!row) return null;
  const { token, claims } = signContextToken({
    installationId,
    slug: row.slug,
    userId: user.id,
    sessionId,
    teamId: area === "instance" ? null : await requireActiveTeamId(),
  });
  return { token, expiresAt: claims.expiresAt };
}

/** Why `issueContextToken` signed none, for who clicked. */
export async function contextRefusal(
  installationId: string,
  area: PageArea,
): Promise<UserError> {
  try {
    if (!(await activeInstallations()).some((r) => r.id === installationId))
      return userError("instance.extensions.off");
    const user = await getCurrentUser();
    return clickRefusal(
      user!.id,
      area === "instance" ? null : await requireActiveTeamId(),
    );
  } catch (e) {
    // The team the address names is gone for them, or asks something of them first.
    return e instanceof UserError && e.key !== "access.noActiveTeam"
      ? e
      : userError("access.notMember");
  }
}

/** `toasts`: what the worker had to say, in the language of who clicked; Deplo shows them, not the page. */
export type CallAnswer = (
  | { ok: true; value: unknown }
  | { ok: false; error: { code: ErrorCode | "EXPIRED"; message: string } }
) & { toasts?: Toast[] };

const fail = (code: ErrorCode | "EXPIRED", message: string): CallAnswer => ({
  ok: false,
  error: { code, message },
});

/** Runs one of the installation's functions as the person the token names; the Judge decides inside. */
export async function callExtensionFunction(
  installationId: string,
  request: { token: unknown; fn: unknown; input: unknown },
): Promise<CallAnswer> {
  const claims = verifyContextToken(request.token);
  // EXPIRED tells the Shell to renew and try once more; it is never sent on to the page.
  if (!claims || claims.installationId !== installationId)
    return fail("EXPIRED", "The page's access expired.");
  const user = await getCurrentUser();
  if (
    !user ||
    user.id !== claims.userId ||
    (await currentSessionId()) !== claims.sessionId
  )
    return fail("EXPIRED", "The page's access expired.");
  if (typeof request.fn !== "string" || request.fn.length > 200)
    return fail("BAD_INPUT", "The function name is not valid.");
  if (!(await betaFeatureOn("extensions")))
    return fail("UNAVAILABLE", userError("instance.extensions.off").localized);
  const outcome = await runWorker(
    installationId,
    { group: "functions", name: request.fn },
    {
      trigger: "ui",
      teamId: claims.teamId,
      userId: user.id,
      input: request.input ?? null,
    },
  );
  const answer: CallAnswer = outcome.ok
    ? { ok: true, value: outcome.value }
    : fail(
        outcome.code ??
          (outcome.failure === "timeout" ? "TIMEOUT" : "UNAVAILABLE"),
        outcome.message,
      );
  if (!outcome.toasts) return answer;
  const messages = await extensionMessages(installationId, currentLocale());
  return {
    ...answer,
    toasts: outcome.toasts.map((t) => ({
      ...t,
      message: messages[t.message] ?? t.message,
    })),
  };
}

// Architecture §10: opened in a tab of its own it still runs sandboxed, never on the panel's origin.
export const PAGE_CSP = [
  "sandbox allow-scripts",
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join("; ");

const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const SERVED_DIRS = new Set(["dist", "static"]);
// Install check 6's types: a package installed before it cannot serve another one either.
const STATIC_TYPES = new Set([
  "png",
  "webp",
  "jpg",
  "jpeg",
  "svg",
  "woff2",
  "json",
]);
const TYPES: Record<string, string> = {
  mjs: "text/javascript; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  map: "application/json; charset=utf-8",
};

/** A file of `dist/` or `static/` a package ships, by URL segments; null for anything else. */
function assetFile(dir: string, segments: string[]): string | null {
  if (segments.length < 2 || !SERVED_DIRS.has(segments[0])) return null;
  if (!segments.every((s) => SEGMENT.test(s) && s !== "." && s !== ".."))
    return null;
  const file = join(dir, ...segments);
  const rel = relative(dir, file);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  return file;
}

const escapeAttr = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

// The panel's fonts and controls, under the extension's own styles (public/extension-ui).
const BASE_STYLE =
  '<link rel="preload" href="/extension-ui/geist-latin.woff2" as="font" type="font/woff2" crossorigin>' +
  '<link rel="stylesheet" href="/extension-ui/base.css">';

function wrapper(
  row: Pick<typeof extensionInstallations.$inferSelect, "id" | "updatedAt">,
  m: Manifest,
  dark: boolean,
) {
  const ui = m.ui as NonNullable<Manifest["ui"]>;
  // One version can be set up again with other files: the time keeps a browser from reusing the old ones.
  const version = `${m.version}~${Date.parse(row.updatedAt ?? "") || 0}`;
  const url = (path: string) => escapeAttr(assetUrl(row.id, version, path));
  const style = ui.styles
    ? `<link rel="stylesheet" href="${url(ui.styles)}">`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="${dark ? "dark" : "light"}">${BASE_STYLE}${style}</head><body><script type="module" src="${url(ui.entry)}"></script></body></html>`;
}

const versionOnDisk = (dir: string) =>
  readFile(join(dir, "manifest.json"), "utf8").then(
    (raw) => (JSON.parse(raw) as { version?: unknown }).version,
    () => null,
  );

/** What the page route serves: the HTML around `ui.entry` for no segments, else a packaged file of the installed version. */
export async function extensionAsset(
  installationId: string,
  segments: string[],
  dark = false,
): Promise<{ body: Uint8Array<ArrayBuffer> | string; type: string } | null> {
  if (!/^[A-Za-z0-9_-]+$/.test(installationId)) return null;
  if (!(await betaFeatureOn("extensions"))) return null;
  const [row] = await getDb()
    .select()
    .from(extensionInstallations)
    .where(
      and(
        eq(extensionInstallations.id, installationId),
        eq(extensionInstallations.status, "active"),
      ),
    );
  const m = row && manifestOf(row);
  if (!m?.ui) return null;
  if (segments.length === 0)
    return {
      body: wrapper(row, m, dark),
      type: "text/html; charset=utf-8",
    };
  // Cached for good, so only the version asked for; an update swaps the files just before its row commits.
  const [named, ...path] = segments;
  const [version] = named.split("~");
  const dir = installationDir(installationId);
  if (version !== m.version || version !== (await versionOnDisk(dir)))
    return null;
  const file = assetFile(dir, path);
  if (!file) return null;
  const ext = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
  const type = TYPES[ext];
  if (!type || (path[0] === "static" && !STATIC_TYPES.has(ext))) return null;
  try {
    return {
      body: new Uint8Array(await readFile(/* turbopackIgnore: true */ file)),
      type,
    };
  } catch {
    return null;
  }
}
