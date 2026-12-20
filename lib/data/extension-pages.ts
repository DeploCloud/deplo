import "server-only";

import { readFile } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";

import { type Manifest, readAction } from "@deplocloud/sdk/manifest";
import type { ErrorCode } from "@deplocloud/sdk/ui";
import { and, eq } from "drizzle-orm";

import { currentSessionId, getCurrentUser } from "../auth/current-user";
import { getDb } from "../db/client";
import { memberships } from "../db/schema/control-plane/access-control";
import { extensionInstallations } from "../db/schema/control-plane/extensions";
import { workerHealth, type WorkerHealth } from "../extensions/breaker";
import {
  signContextToken,
  verifyContextToken,
} from "../extensions/context-token";
import { installationDir } from "../extensions/files";
import { STATIC_TYPES } from "../extensions/static-files";
import {
  functionPermissionProblem,
  type FunctionPerson,
} from "../extensions/judge";
import { runWorker } from "../extensions/worker-run";
import {
  isInstanceAdmin,
  memberExtensionGrants,
  memberHoldsTeamWide,
  membershipFor,
  requireActiveTeamId,
  storedInstanceAdmin,
} from "../membership";
import { cache } from "../request-cache";
import { experimentalFeaturesOn } from "./experimental-features/settings";
import { ensureTeamRoles } from "./roles/builtin-roles";

type Row = typeof extensionInstallations.$inferSelect;

export interface ExtensionPageLink {
  path: string;
  title: string;
  // Flat, under the team: /extensions/<slug> for the page at "/".
  href: string;
}

export interface ExtensionPages {
  installationId: string;
  slug: string;
  name: string;
  iconUrl: string | null;
  pages: ExtensionPageLink[];
}

export interface ExtensionPageView extends ExtensionPages {
  page: ExtensionPageLink;
  frameUrl: string;
  messages: Record<string, string>;
  worker: WorkerHealth | null;
  isAdmin: boolean;
}

const manifestOf = (row: Row) => row.manifest as Manifest;
export const uiBase = (installationId: string) =>
  `/api/extensions/${installationId}/ui`;
const pageHref = (slug: string, path: string) =>
  `/extensions/${slug}${path === "/" ? "" : path}`;

async function readLocale(
  installationId: string,
  lang: string,
): Promise<Record<string, string>> {
  try {
    const raw = JSON.parse(
      await readFile(
        join(installationDir(installationId), "locales", `${lang}.json`),
        "utf8",
      ),
    ) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).filter(([, v]) => typeof v === "string"),
    ) as Record<string, string>;
  } catch {
    return {};
  }
}

/** The package's messages in `lang`, each missing key filled from English. */
export async function extensionMessages(
  installationId: string,
  lang: string,
): Promise<Record<string, string>> {
  const [en, own] = await Promise.all([
    readLocale(installationId, "en"),
    lang === "en" ? {} : readLocale(installationId, lang),
  ]);
  return { ...en, ...own };
}

// Experimental features on, an active installation with pages, and a function this person may click.
const visibleInstallations = cache(async (): Promise<Row[]> => {
  if (!(await experimentalFeaturesOn())) return [];
  const user = await getCurrentUser();
  if (!user) return [];
  const teamId = await requireActiveTeamId();
  const member = await membershipFor(user.id, teamId);
  if (!member) return [];
  // A team that never opened Members or Roles adopts its built-in roles here, and with them their function permissions.
  const [own] = await getDb()
    .select({ roleId: memberships.roleId })
    .from(memberships)
    .where(eq(memberships.id, member.id));
  if (own && !own.roleId) await ensureTeamRoles(getDb(), teamId);
  const person: FunctionPerson = {
    capabilities: member.capabilities,
    extensionPermissions: await memberExtensionGrants(user.id, teamId),
    wholeTeam: await memberHoldsTeamWide(user.id, teamId, "view"),
    instanceAdmin: await storedInstanceAdmin(user.id),
  };
  const rows = await getDb()
    .select()
    .from(extensionInstallations)
    .where(eq(extensionInstallations.status, "active"))
    .orderBy(extensionInstallations.slug);
  return rows.filter((row) => {
    const m = manifestOf(row);
    return (
      !!m.ui?.pages?.length &&
      Object.values(m.actions ?? {}).some(
        (p) => functionPermissionProblem(readAction(p), person, m) === null,
      )
    );
  });
});

function pagesOf(row: Row, messages: Record<string, string>): ExtensionPages {
  const m = manifestOf(row);
  return {
    installationId: row.id,
    slug: row.slug,
    name: messages.name ?? m.name,
    iconUrl: m.ui?.icon ? `${uiBase(row.id)}/${m.ui.icon}` : null,
    pages: (m.ui?.pages ?? []).map((p) => ({
      path: p.path,
      title: messages[`pages.${p.path}.title`] ?? p.title,
      href: pageHref(row.slug, p.path),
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

/** One page of an extension the person may open, with what its Shell needs; null when they may not. */
export async function getExtensionPage(
  slug: string,
  path: string,
  lang: string,
): Promise<ExtensionPageView | null> {
  const row = (await visibleInstallations()).find((r) => r.slug === slug);
  if (!row) return null;
  const messages = await extensionMessages(row.id, lang);
  const pages = pagesOf(row, messages);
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

/** A fresh Extension Context Token for an installation the person may open, in the active team. */
export async function issueContextToken(
  installationId: string,
): Promise<{ token: string; expiresAt: number } | null> {
  const user = await getCurrentUser();
  const sessionId = await currentSessionId();
  if (!user || !sessionId) return null;
  const row = (await visibleInstallations()).find(
    (r) => r.id === installationId,
  );
  if (!row) return null;
  const { token, claims } = signContextToken({
    installationId,
    slug: row.slug,
    userId: user.id,
    sessionId,
    teamId: await requireActiveTeamId(),
  });
  return { token, expiresAt: claims.expiresAt };
}

export type CallAnswer =
  | { ok: true; value: unknown }
  | { ok: false; error: { code: ErrorCode | "EXPIRED"; message: string } };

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
  if (!(await experimentalFeaturesOn()))
    return fail("UNAVAILABLE", "Experimental features are off.");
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
  if (outcome.ok) return { ok: true, value: outcome.value };
  if (outcome.code) return fail(outcome.code, outcome.message);
  return fail(
    outcome.failure === "timeout" ? "TIMEOUT" : "UNAVAILABLE",
    outcome.message,
  );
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
export function assetFile(dir: string, segments: string[]): string | null {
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

function wrapper(installationId: string, ui: NonNullable<Manifest["ui"]>) {
  const base = uiBase(installationId);
  const style = ui.styles
    ? `<link rel="stylesheet" href="${escapeAttr(`${base}/${ui.styles}`)}">`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${style}</head><body><script type="module" src="${escapeAttr(`${base}/${ui.entry}`)}"></script></body></html>`;
}

/** What the page route serves: the HTML around `ui.entry` for no segments, else a packaged file. */
export async function extensionAsset(
  installationId: string,
  segments: string[],
): Promise<{ body: Uint8Array<ArrayBuffer> | string; type: string } | null> {
  if (!/^[A-Za-z0-9_-]+$/.test(installationId)) return null;
  if (!(await experimentalFeaturesOn())) return null;
  const [row] = await getDb()
    .select()
    .from(extensionInstallations)
    .where(
      and(
        eq(extensionInstallations.id, installationId),
        eq(extensionInstallations.status, "active"),
      ),
    );
  const ui = row && manifestOf(row).ui;
  if (!ui) return null;
  if (segments.length === 0)
    return {
      body: wrapper(installationId, ui),
      type: "text/html; charset=utf-8",
    };
  const file = assetFile(installationDir(installationId), segments);
  if (!file) return null;
  const ext = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
  const type = TYPES[ext];
  if (!type || (segments[0] === "static" && !STATIC_TYPES.has(ext)))
    return null;
  try {
    return { body: new Uint8Array(await readFile(file)), type };
  } catch {
    return null;
  }
}
