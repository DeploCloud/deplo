import "server-only";

import { assertUser, currentSessionId } from "../auth/current-user";
import {
  currentIdentity,
  runWithIdentity,
  type RequestIdentity,
} from "../auth/request-context";
import { foldQuery, matchRank, matchesQuery } from "../match-query";
import { getActiveTeamId, isInstanceAdmin } from "../membership";
import type { AppStatus } from "../types/app";
import type { DatabaseStatus, DatabaseType } from "../types/database";
import type { DomainStatus } from "../types/domain";
import type { ID } from "../types/identity";
import type { Server, ServerStatus } from "../types/server";
import { listCatalog } from "@/lib/templates/catalog";
import { listApps } from "./apps/listing";
import { listTeamCronJobs } from "./crons/listing";
import { listDatabases } from "./databases/rows";
import { listDomains } from "./domains/crud";
import { listAllEnvironmentsForTeam } from "./environments";
import { listFolders } from "./folders";
import { listMembers } from "./members/roster";
import { listProjects } from "./projects/read";
import { listRoles } from "./roles/role-list";
import { listAllServers, listServers } from "./servers/roster";
import { listMyTeams } from "./teams";
import { listMcpTeams } from "./mcp-clients";

export interface SearchTeam {
  id: ID;
  name: string;
  slug: string;
  avatarUrl: string | null;
}

export interface SearchApp {
  id: ID;
  name: string;
  slug: string;
  logo: string | null;
  logoTone: "dark" | "light" | null;
  status: AppStatus;
  productionUrl: string | null;
  team: SearchTeam;
}

export interface SearchDatabase {
  id: ID;
  name: string;
  logo: string | null;
  type: DatabaseType;
  status: DatabaseStatus;
  team: SearchTeam;
}

export interface SearchServer {
  id: ID;
  name: string;
  host: string;
  status: ServerStatus;
}

export interface SearchProject {
  id: ID;
  name: string;
  slug: string;
  appCount: number;
  team: SearchTeam;
}

export interface SearchEnvironment {
  id: ID;
  name: string;
  slug: string;
  kind: string;
  projectId: ID;
  projectName: string;
  team: SearchTeam;
}

export interface SearchFolder {
  id: ID;
  name: string;
  appCount: number;
  team: SearchTeam;
}

export interface SearchDomain {
  id: ID;
  name: string;
  appSlug: string;
  appName: string;
  status: DomainStatus;
  team: SearchTeam;
}

export interface SearchRole {
  id: ID;
  name: string;
  description: string | null;
  memberCount: number;
  team: SearchTeam;
}

export interface SearchMember {
  userId: ID;
  name: string;
  username: string;
  roleName: string | null;
  avatarUrl: string | null;
  avatarColor: string;
  team: SearchTeam;
}

export interface SearchCron {
  id: ID;
  name: string;
  schedule: string;
  enabled: boolean;
  targetKind: string;
  targetRef: string;
  targetName: string;
  team: SearchTeam;
}

export interface SearchTemplate {
  slug: string;
  name: string;
  logo: string | null;
  logoTone: "dark" | "light" | null;
}

export interface SearchResults {
  apps: SearchApp[];
  databases: SearchDatabase[];
  servers: SearchServer[];
  projects: SearchProject[];
  environments: SearchEnvironment[];
  folders: SearchFolder[];
  domains: SearchDomain[];
  members: SearchMember[];
  roles: SearchRole[];
  cronJobs: SearchCron[];
  templates: SearchTemplate[];
}

export type SearchKind =
  | "app"
  | "database"
  | "server"
  | "project"
  | "environment"
  | "folder"
  | "domain"
  | "member"
  | "role"
  | "cron"
  | "template";

export const ALL_SEARCH_KINDS: SearchKind[] = [
  "app",
  "database",
  "server",
  "project",
  "environment",
  "folder",
  "domain",
  "member",
  "role",
  "cron",
  "template",
];

const MAX_HITS = 50;

const EMPTY: SearchResults = {
  apps: [],
  databases: [],
  servers: [],
  projects: [],
  environments: [],
  folders: [],
  domains: [],
  members: [],
  roles: [],
  cronJobs: [],
  templates: [],
};

interface Ranked<T> {
  home: 0 | 1;
  rank: number;
  hit: T;
}

function rank<S, T>(
  rows: S[],
  fieldsOf: (row: S) => string[],
  toHit: (row: S) => T,
  query: string,
  home: 0 | 1,
): Ranked<T>[] {
  const out: Ranked<T>[] = [];
  for (const row of rows) {
    const fields = fieldsOf(row);
    if (!matchesQuery(query, ...fields)) continue;
    out.push({ home, rank: matchRank(query, ...fields), hit: toHit(row) });
  }
  return out;
}

function top<T>(rows: Ranked<T>[], key?: (hit: T) => string): T[] {
  const sorted = rows
    .sort((a, b) => a.home - b.home || a.rank - b.rank)
    .map((r) => r.hit);
  if (!key) return sorted.slice(0, MAX_HITS);
  const seen = new Map<string, T>();
  for (const hit of sorted) if (!seen.has(key(hit))) seen.set(key(hit), hit);
  return [...seen.values()].slice(0, MAX_HITS);
}

// An import machine has no page, so a hit on it would only 404.
const rankServers = (rows: Server[], query: string, home: 0 | 1) =>
  rank(
    rows.filter((s) => !s.importOnly),
    (s) => [s.name, s.host, s.id],
    (s) => ({ id: s.id, name: s.name, host: s.host, status: s.status }),
    query,
    home,
  );

async function inTeam<T>(
  identity: RequestIdentity | null,
  userId: ID,
  teamId: ID,
  read: () => Promise<T[]>,
): Promise<T[]> {
  // Without the session, the passkey mandate would read this as a token and wave it through.
  const sessionId = (await currentSessionId()) ?? undefined;
  try {
    return await runWithIdentity(
      { ...(identity ?? {}), userId, teamId, sessionId },
      read,
    );
  } catch {
    return [];
  }
}

export async function search(
  query: string,
  kinds: SearchKind[] = ALL_SEARCH_KINDS,
): Promise<SearchResults> {
  if (!foldQuery(query)) return EMPTY;

  const want = new Set(kinds);
  const identity = currentIdentity();
  const user = await assertUser();
  const activeTeamId = await getActiveTeamId();
  const mcp = identity?.token?.mcp ? await listMcpTeams() : null;
  const teams = (await listMyTeams()).filter(
    (t) =>
      !mcp || mcp.some((m) => m.id === t.id && m.mcpEnabled && m.canConnect),
  );

  const found = await Promise.all(
    teams.map(async (t) => {
      const team: SearchTeam = {
        id: t.id,
        name: t.name,
        slug: t.slug,
        avatarUrl: t.avatarUrl,
      };
      const home: 0 | 1 = t.id === activeTeamId ? 0 : 1;
      const on = <T>(kind: SearchKind, read: () => Promise<T[]>) =>
        want.has(kind)
          ? inTeam(identity, user.id, t.id, read)
          : Promise.resolve<T[]>([]);

      const [
        apps,
        databases,
        servers,
        projects,
        environments,
        folders,
        domains,
        members,
        roles,
        crons,
      ] = await Promise.all([
        on("app", listApps),
        on("database", listDatabases),
        on("server", listServers),
        on("project", listProjects),
        on("environment", listAllEnvironmentsForTeam),
        on("folder", listFolders),
        on("domain", () => listDomains()),
        on("member", listMembers),
        on("role", listRoles),
        on("cron", listTeamCronJobs),
      ]);

      const mine = <R extends { teamId: string }>(rows: R[]) =>
        rows.filter((r) => r.teamId === t.id);

      return {
        apps: rank(
          mine(apps),
          (a) => [a.name, a.slug, a.id],
          (a) => ({
            id: a.id,
            name: a.name,
            slug: a.slug,
            logo: a.logo,
            logoTone: a.logoTone,
            status: a.status,
            productionUrl: a.productionUrl,
            team,
          }),
          query,
          home,
        ),
        databases: rank(
          mine(databases),
          (d) => [d.name, d.id],
          (d) => ({
            id: d.id,
            name: d.name,
            logo: d.logo,
            type: d.type,
            status: d.status,
            team,
          }),
          query,
          home,
        ),
        servers: rankServers(servers, query, home),
        projects: rank(
          mine(projects),
          (p) => [p.name, p.slug, p.id],
          (p) => ({
            id: p.id,
            name: p.name,
            slug: p.slug,
            appCount: p.appCount,
            team,
          }),
          query,
          home,
        ),
        environments: rank(
          environments,
          (e) => [e.name, e.slug, e.projectName],
          (e) => ({
            id: e.id,
            name: e.name,
            slug: e.slug,
            kind: e.kind,
            projectId: e.projectId,
            projectName: e.projectName,
            team,
          }),
          query,
          home,
        ),
        folders: rank(
          mine(folders),
          (f) => [f.name, f.id],
          (f) => ({ id: f.id, name: f.name, appCount: f.appCount, team }),
          query,
          home,
        ),
        domains: rank(
          domains,
          (d) => [d.name, d.id],
          (d) => ({
            id: d.id,
            name: d.name,
            appSlug: d.appSlug,
            appName: d.serviceName,
            status: d.status,
            team,
          }),
          query,
          home,
        ),
        members: rank(
          members,
          (m) => [m.name, m.username],
          (m) => ({
            userId: m.userId,
            name: m.name,
            username: m.username,
            roleName: m.roleName,
            avatarUrl: m.avatarUrl,
            avatarColor: m.avatarColor,
            team,
          }),
          query,
          home,
        ),
        roles: rank(
          roles,
          (r) => [r.name, r.description ?? ""],
          (r) => ({
            id: r.id,
            name: r.name,
            description: r.description,
            memberCount: r.memberCount,
            team,
          }),
          query,
          home,
        ),
        cronJobs: rank(
          mine(crons),
          (c) => [c.name, c.targetName, c.id],
          (c) => ({
            id: c.id,
            name: c.name,
            schedule: c.schedule,
            enabled: c.enabled,
            targetKind: c.targetKind,
            targetRef: c.targetRef,
            targetName: c.targetName,
            team,
          }),
          query,
          home,
        ),
      };
    }),
  );

  // An instance admin manages every server, granted to one of their teams or not.
  const everyServer =
    want.has("server") && (await isInstanceAdmin())
      ? rankServers(await listAllServers(), query, 1)
      : [];

  const templates = want.has("template")
    ? rank(
        await listCatalog().catch(() => []),
        (c) => [c.name, c.slug],
        (c) => ({
          slug: c.slug,
          name: c.name,
          logo: c.logo,
          logoTone: c.accent && "tone" in c.accent ? c.accent.tone : null,
        }),
        query,
        0,
      )
    : [];

  return {
    apps: top(found.flatMap((f) => f.apps)),
    databases: top(found.flatMap((f) => f.databases)),
    servers: top(
      [...found.flatMap((f) => f.servers), ...everyServer],
      (s) => s.id,
    ),
    projects: top(found.flatMap((f) => f.projects)),
    environments: top(found.flatMap((f) => f.environments)),
    folders: top(found.flatMap((f) => f.folders)),
    domains: top(found.flatMap((f) => f.domains)),
    members: top(found.flatMap((f) => f.members)),
    roles: top(found.flatMap((f) => f.roles)),
    cronJobs: top(found.flatMap((f) => f.cronJobs)),
    templates: top(templates),
  };
}
