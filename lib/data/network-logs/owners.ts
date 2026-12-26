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
import { loadTeamAt } from "../workload-transfers";
import { hidePanelToken } from "./panel-path";
import type { NetworkLogRow } from "./search";

export type Hold = typeof ipAssignments.$inferSelect;

export interface Owner {
  teamId: string | null;
  /** The team it belongs to today, when that is another one; with `ownerToday`, the team of the domain visited. */
  nowTeamId: string | null;
  appId: string | null;
  name: string | null;
  /** Nothing proves the team: it is only who owns the App or the database today, or who had the address then ("own"). */
  ownerToday: boolean;
  /** Whose the address was at the row's time: "none" when no team is on record, null when the log does not say which address it was. */
  address: "own" | "shared" | "other" | "none" | null;
}

export interface Tagged {
  ms: number;
  owner: Owner;
  hold: Hold | null;
  row: NetworkLogRow;
}

interface Workload {
  /** The App's, or the database's: what a transfer is recorded under. */
  id: string;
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
  id: appsTable.id,
  appId: appsTable.id,
  teamId: appsTable.teamId,
  name: appsTable.name,
};

/** The team that had the App at that time; without one, what the network, the container or the address's history says. */
export async function tagConnections(
  read: {
    serverId: string;
    serverName: string;
    connections: ConnectionRow[];
  }[],
  held: Hold[],
  ip: string,
  /** The servers whose pool has the address as shared. */
  sharedOn: Set<string>,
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
      .select({ key: appsTable.id, ...app })
      .from(appsTable)
      .where(inArray(appsTable.id, ids)),
    db
      .select({ key: appPreviews.id, ...app })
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
  for (const { key, ...w } of [
    ...databases.map((d) => ({ ...d, key: d.id, appId: null })),
    ...previews,
    ...apps,
  ])
    byId.set(key, w);
  const teamAt = await loadTeamAt([
    ...new Set([...byId.values(), ...bySlug].map((w) => w.id).concat(ids)),
  ]);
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
      const had = teamAt(today?.id ?? r.appId, r.unixMs, today?.teamId ?? null);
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
        had ||
        teamOfNetwork(r) ||
        r.teamId ||
        (r.appId && hold?.appId === r.appId ? hold.teamId : null);
      // A stack's own network leaves from the server's usual address, whoever has it: alone it proves nothing.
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
          address: !known
            ? null
            : hold
              ? own
                ? "own"
                : "other"
              : sharedOn.has(serverId)
                ? "shared"
                : "none",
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
// The page of a suspended App and the server agents' link to the panel.
const PLATFORM_ROUTER = /^(?:suspended-web(?:secure)?(?:-.*)?|link)$/;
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

  const teamAt = await loadTeamAt([
    ...new Set([...apps, ...routes].map((a) => a.id)),
  ]);
  const ofThen = (a: Workload, r: AccessRow): Owner => {
    const then = teamAt(a.id, r.unixMs, a.teamId);
    return {
      ...NOBODY,
      appId: a.appId,
      name: a.name,
      teamId: then ?? a.teamId,
      nowTeamId: then && then !== a.teamId ? a.teamId : null,
      ownerToday: !then,
    };
  };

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
    if (exact) return ofThen(exact, r);
    const stacks = alive.filter(
      (a) => body.startsWith(a.slug) && writes(a, body, r),
    );
    if (stacks.length === 1) return ofThen(stacks[0]!, r);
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
    if (!route) return null;
    const owner = ofThen(route, r);
    return { ...owner, ownerToday: !owner.nowTeamId };
  };

  return read.flatMap(({ serverName, visits }) =>
    visits.map((r) => {
      const named = routerBody(r);
      const body = named && !PLATFORM_ROUTER.test(named) ? named : null;
      const domainOf = byDomain(r);
      let owner = body ? byRouter(body, r) : domainOf;
      // A hand-written router can carry another App's name: the two teams are both said, neither as proven.
      if (owner?.teamId && domainOf && domainOf.teamId !== owner.teamId)
        owner = {
          ...owner,
          nowTeamId: domainOf.teamId,
          ownerToday: true,
        };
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
