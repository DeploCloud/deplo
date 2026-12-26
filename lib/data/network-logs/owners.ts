import "server-only";

import { eq, inArray } from "drizzle-orm";

import type { AccessRow, ConnectionRow } from "../../agent/gen/server_logs";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { appPreviews } from "../../db/schema/control-plane/deployments";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import type { ipAssignments } from "../../db/schema/control-plane/network";
import { environments, projects } from "../../db/schema/control-plane/projects";
import { composeServiceNames } from "../../deploy/compose-stack/compose-read";
import { domainRouterKey } from "../../deploy/compose-stack/domain-routers";
import { standInName } from "../../deploy/overlap";
import {
  appSlugFromDeployKey,
  isSuffixedDeployKey,
  stackName,
} from "../../deploy/deploy-key";
import { canonicalHost } from "../../host-address";
import { hidePanelToken } from "./panel-path";
import type { NetworkLogRow } from "./search";

export type Hold = typeof ipAssignments.$inferSelect;

export interface Owner {
  teamId: string | null;
  /** The team it belongs to today, when that is another one. */
  nowTeamId: string | null;
  appId: string | null;
  name: string | null;
  /** Nothing proves the team: it is only who owns the App or the database today, or who had the address then ("own"). */
  ownerToday: boolean;
  /** Whose the address was at the row's time; null when the log does not say which address it was. */
  address: "own" | "shared" | "other" | null;
}

export interface Tagged {
  ms: number;
  owner: Owner;
  hold: Hold | null;
  row: NetworkLogRow;
}

interface Workload {
  appId: string | null;
  teamId: string;
  name: string;
}

const NOBODY: Owner = {
  teamId: null,
  nowTeamId: null,
  appId: null,
  name: null,
  ownerToday: false,
  address: null,
};

const iso = (ms: number) => new Date(ms).toISOString();
const after = (s: string, prefix: string) =>
  s.startsWith(prefix) ? s.slice(prefix.length) : "";

const TEAM_NETWORK = /^deplo-team-(team_[a-z0-9]+)$/;
/** The slug of the stack that could own a network, which Docker names `deplo-<slug>_<network>`. */
const stackOf = (network: string) => /^deplo-([^_]+)_/.exec(network)?.[1] ?? "";

export const holdCovers = (h: Hold, ms: number) =>
  Date.parse(h.assignedAt) <= ms &&
  (!h.releasedAt || ms < Date.parse(h.releasedAt));

const app = {
  appId: appsTable.id,
  teamId: appsTable.teamId,
  name: appsTable.name,
};

/** The team is the one its network, its container or the address's own history names, today's only when none does. */
export async function tagConnections(
  read: {
    serverId: string;
    serverName: string;
    connections: ConnectionRow[];
  }[],
  held: Hold[],
  ip: string,
): Promise<Tagged[]> {
  const all = read.flatMap((r) => r.connections);
  if (!all.length) return [];
  const db = getDb();
  const ids = [...new Set(all.map((r) => r.appId).filter(Boolean))];
  const envIds = [...new Set(all.map((r) => after(r.network, "deplo-env-")))];
  const slugs = [
    ...new Set(
      all.flatMap((r) => [
        stackOf(r.network),
        ...(isSuffixedDeployKey(r.slug) ? [appSlugFromDeployKey(r.slug)] : []),
      ]),
    ),
  ];
  const [apps, previews, bySlug, databases, envs] = await Promise.all([
    db
      .select({ id: appsTable.id, ...app })
      .from(appsTable)
      .where(inArray(appsTable.id, ids)),
    db
      .select({ id: appPreviews.id, ...app })
      .from(appPreviews)
      .innerJoin(appsTable, eq(appsTable.id, appPreviews.appId))
      .where(inArray(appPreviews.id, ids)),
    db
      .select({ slug: appsTable.slug, createdAt: appsTable.createdAt, ...app })
      .from(appsTable)
      .where(inArray(appsTable.slug, slugs)),
    db
      .select({
        id: databasesTable.id,
        teamId: databasesTable.teamId,
        name: databasesTable.name,
      })
      .from(databasesTable)
      .where(inArray(databasesTable.id, ids)),
    db
      .select({ id: environments.id, teamId: projects.teamId })
      .from(environments)
      .innerJoin(projects, eq(projects.id, environments.projectId))
      .where(inArray(environments.id, envIds)),
  ]);
  const byId = new Map<string, Workload>();
  for (const { id, ...w } of [
    ...databases.map((d) => ({ ...d, appId: null })),
    ...previews,
    ...apps,
  ])
    byId.set(id, w);
  const teamOfEnv = new Map(envs.map((e) => [e.id, e.teamId]));
  const workloadOf = (r: ConnectionRow): Workload | undefined =>
    byId.get(r.appId) ??
    (isSuffixedDeployKey(r.slug)
      ? bySlug.find(
          (a) =>
            a.slug === appSlugFromDeployKey(r.slug) &&
            Date.parse(a.createdAt) <= r.unixMs,
        )
      : undefined);

  /** The team of a team's or an Environment's network; none of a stack's own, whose name its App's owner chooses. */
  const teamOfNetwork = ({ network, slug }: ConnectionRow): string | null =>
    (slug && network.startsWith(`${stackName(slug)}_`)) ||
    bySlug.some((a) => a.slug === stackOf(network))
      ? null
      : (TEAM_NETWORK.exec(network)?.[1] ??
        teamOfEnv.get(after(network, "deplo-env-")) ??
        null);

  return read.flatMap(({ serverId, serverName, connections }) =>
    connections.map((r) => {
      const today = workloadOf(r);
      const known = !r.egressIp || canonicalHost(r.egressIp) === ip;
      const hold =
        (known &&
          held.find(
            (h) => h.serverId === serverId && holdCovers(h, r.unixMs),
          )) ||
        null;
      const holdFits =
        hold &&
        (!hold.appId ||
          !r.appId ||
          hold.appId === r.appId ||
          hold.appId === today?.appId);
      const then =
        teamOfNetwork(r) ||
        r.teamId ||
        // A stack's own network leaves from the server's usual address, whoever has it: alone it proves nothing.
        (holdFits && (hold.appId || hold.teamId === today?.teamId)
          ? hold.teamId
          : null);
      const teamId =
        then || today?.teamId || (holdFits ? hold.teamId : null) || null;
      const own = Boolean(holdFits && hold.teamId === teamId);
      return {
        ms: r.unixMs,
        hold: own ? hold : null,
        owner: {
          teamId,
          nowTeamId: today && today.teamId !== teamId ? today.teamId : null,
          appId: today?.appId ?? (r.appId.startsWith("prj_") ? r.appId : null),
          name:
            today?.name ??
            (own && r.appId && hold?.appId === r.appId ? hold.appName : null) ??
            (r.slug || null),
          ownerToday: !then && teamId !== null,
          address: !known ? null : !hold ? "shared" : own ? "own" : "other",
        },
        row: {
          at: iso(r.unixMs),
          serverName,
          protocol: r.protocol,
          sourceIp: r.sourceIp,
          sourcePort: r.sourcePort,
          egressIp: r.egressIp,
          destinationIp: r.destinationIp,
          destinationPort: r.destinationPort,
          container: r.container,
          network: r.network,
        },
      };
    }),
  );
}

const routerBody = (r: AccessRow) =>
  /^deplo-(.+)@docker$/.exec(r.router)?.[1] ?? null;
// One image: the slug, then maybe a preview, then maybe a suffix that opens with the port.
const ONE_IMAGE = /^([a-z0-9-]+)(?:__pr-\d+)?(?:__\d+(?:-.*)?)?$/;

/** Every slug a stack's router could start with: nothing marks where the slug ends and the service begins. */
function slugsOf(body: string): string[] {
  const head = appSlugFromDeployKey(body);
  return [
    head,
    ...[...head.matchAll(/-/g)].map((m) => head.slice(0, m.index)),
  ].filter(Boolean);
}

/** By the router that answered, which names the App of that time; by the domain only when it names none. */
export async function tagVisits(
  read: { serverName: string; visits: AccessRow[] }[],
): Promise<Tagged[]> {
  const all = read.flatMap((r) => r.visits);
  if (!all.length) return [];
  const db = getDb();
  const hosts = [...new Set(all.map((r) => r.host.toLowerCase()))];
  const slugs = [...new Set(all.flatMap((r) => slugsOf(routerBody(r) ?? "")))];
  const [apps, domains, previews] = await Promise.all([
    db
      .select({
        slug: appsTable.slug,
        compose: appsTable.compose,
        createdAt: appsTable.createdAt,
        ...app,
      })
      .from(appsTable)
      .where(inArray(appsTable.slug, slugs)),
    db
      .select({
        host: domainsTable.name,
        prefix: domainsTable.pathPrefix,
        createdAt: domainsTable.createdAt,
        ...app,
      })
      .from(domainsTable)
      .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId))
      .where(inArray(domainsTable.name, hosts)),
    db
      .select({
        host: appPreviews.host,
        createdAt: appPreviews.createdAt,
        ...app,
      })
      .from(appPreviews)
      .innerJoin(appsTable, eq(appsTable.id, appPreviews.appId))
      .where(inArray(appPreviews.host, hosts)),
  ]);
  const routed = apps.length
    ? await db
        .select({ appId: domainsTable.appId, service: domainsTable.service })
        .from(domainsTable)
        .where(
          inArray(
            domainsTable.appId,
            apps.map((a) => a.appId),
          ),
        )
    : [];
  const services = new Map(
    apps.map((a) => [
      a.appId,
      [
        ...new Set([
          ...composeServiceNames(a.compose),
          ...routed.flatMap((d) =>
            d.appId === a.appId && d.service ? [d.service] : [],
          ),
        ]),
      ].flatMap((s) => [s, standInName(s)]),
    ]),
  );
  const routes = [
    ...domains.map((d) => ({ ...d, prefix: d.prefix ?? "" })),
    ...previews.map((p) => ({ ...p, prefix: "" })),
  ].sort((a, b) => b.prefix.length - a.prefix.length);

  const bornBefore = (a: { createdAt: string }, r: AccessRow) =>
    Date.parse(a.createdAt) <= r.unixMs;
  /** Whether this App's stack writes exactly this router: a service of its own, on this host and path. */
  const writes = (a: (typeof apps)[number], body: string, r: AccessRow) => {
    const preview = /^__pr-\d+/.exec(body.slice(a.slug.length))?.[0] ?? "";
    const stack = stackName(`${a.slug}${preview}`);
    const router = stackName(body);
    const host = r.host.toLowerCase();
    return services.get(a.appId)!.some((service) => {
      const bare = domainRouterKey(stack, service, host).length;
      return [...router.matchAll(/__|$/g)].some(({ index }) => {
        const prefix = r.path.slice(0, Math.max(0, index - bare));
        return (
          router.slice(0, index) ===
          domainRouterKey(stack, service, `${host}${prefix}`)
        );
      });
    });
  };
  const byRouter = (body: string, r: AccessRow): Owner => {
    const slug = ONE_IMAGE.exec(body)?.[1];
    const alive = apps.filter((a) => bornBefore(a, r));
    const exact = alive.find((a) => a.slug === slug);
    if (exact) return ofToday(exact);
    const stacks = alive.filter(
      (a) => body.startsWith(a.slug) && writes(a, body, r),
    );
    if (stacks.length === 1) return ofToday(stacks[0]!);
    const ofStack = body.includes(
      `-${r.host.toLowerCase().replace(/[^a-z0-9_-]/g, "-")}-`,
    );
    return { ...NOBODY, name: ofStack ? null : (slug ?? null) };
  };
  const byDomain = (r: AccessRow): Owner | null => {
    const route = routes.find(
      (d) =>
        d.host === r.host.toLowerCase() &&
        // A plain prefix, as the proxy matches it: `/api` answers `/apis` too.
        r.path.startsWith(d.prefix) &&
        bornBefore(d, r),
    );
    return route ? ofToday(route) : null;
  };

  return read.flatMap(({ serverName, visits }) =>
    visits.map((r) => {
      const body = routerBody(r);
      const owner = body ? byRouter(body, r) : byDomain(r);
      return {
        ms: r.unixMs,
        hold: null,
        owner: owner ?? NOBODY,
        row: {
          at: iso(r.unixMs),
          serverName,
          visitorIp: r.clientIp,
          method: r.method,
          host: r.host,
          // Without an App it may be the panel's own page, whose address can carry a key.
          path: owner ? r.path : hidePanelToken(r.path),
          status: r.status,
          bytes: r.bytes,
          durationMs: r.durationMs,
          router: r.router,
        },
      };
    }),
  );
}

function ofToday({ appId, teamId, name }: Workload): Owner {
  return { ...NOBODY, appId, teamId, name, ownerToday: true };
}
