import "server-only";

import { and, eq, isNull, sql } from "drizzle-orm";

import * as cloudflare from "../../cloudflare/tunnel-api";
import { getDb } from "../../db/client";
import { apps } from "../../db/schema/control-plane/apps";
import {
  dnsProviderTunnels,
  domainDnsRecords,
} from "../../db/schema/control-plane/dns-providers";
import { domains } from "../../db/schema/control-plane/domains";
import { servers } from "../../db/schema/control-plane/servers";
import { canonicalHost } from "../../host-address";
import { messageOf } from "../../utils";
import { recordActivity } from "../activity";
import { loadAppGraph } from "../app-graph-load";
import { instanceFrozen } from "../deplo-move/freeze";
import { appServerAddresses } from "../domains/dns-check";
import { everGivenOn } from "../ip-pool/binding";
import { withKeyedLock } from "../keyed-mutex";
import {
  alignSharedRecords,
  deploRecordTargets,
  hostnameOwner,
} from "./shared-hostname";
import {
  ensureServerTunnel,
  healServerTunnelIngress,
  loadProviderSecret,
  resyncServerTunnel,
  syncTunnelIngress,
  waitForConnector,
  type ProviderSecret,
} from "./tunnels";
import { activityText } from "../../i18n/activity-text";

// A hostname served through a server's tunnel reaches only the proxy of that server. When its App runs somewhere
// else, the hostname moves to the tunnel of the server it runs on now, whose connector Deplo starts there first.

const RECORD_COMMENT = "Deplo app";

type Held = {
  id: string;
  name: string;
  providerId: string;
  recordId: string;
  tunnelId: string | null;
  created: boolean;
};

export type Followed = { moved: string[]; problems: string[] };

/**
 * Points every tunnel hostname the App owns at the tunnel of the server it runs on, unless its own tunnel serves
 * it. `waitMs` is how long a connector that has just started may take to reach Cloudflare; DNS waits for it.
 */
export async function followAppServer(
  appId: string,
  waitMs = 0,
): Promise<Followed> {
  const out: Followed = { moved: [], problems: [] };
  if (await instanceFrozen()) return out;
  const app = await loadAppGraph(appId);
  if (!app?.serverId) return out;
  const rows = await getDb()
    .select({
      id: domains.id,
      name: domains.name,
      providerId: domainDnsRecords.providerId,
      recordId: domainDnsRecords.recordId,
      tunnelId: domainDnsRecords.tunnelId,
      created: domainDnsRecords.created,
    })
    .from(domains)
    .innerJoin(domainDnsRecords, eq(domainDnsRecords.domainId, domains.id))
    .where(and(eq(domains.appId, appId), eq(domains.tunnel, true)));
  const reroute = new Set<string>();
  for (const d of rows) {
    // A path of another App's hostname is served from wherever that App runs.
    if ((await hostnameOwner(d.name))?.id !== d.id) continue;
    try {
      const shared = await withKeyedLock(`domain:${d.name}`, () =>
        pointAtServer(d, app.serverId, waitMs),
      );
      if (!shared) continue;
      for (const a of shared.rerouteApps) reroute.add(a);
      out.moved.push(d.name);
    } catch (e) {
      out.problems.push(`${d.name} (${messageOf(e)})`);
    }
  }
  if (reroute.size > 0) {
    const { rerouteApp } = await import("../../deploy/build/reroute");
    for (const id of reroute) await rerouteApp(id).catch(() => {});
  }
  if (out.moved.length > 0) {
    const [server] = await getDb()
      .select({ name: servers.name })
      .from(servers)
      .where(eq(servers.id, app.serverId));
    await recordActivity(
      "domain",
      activityText("domains.tunnelFollowed", {
        domains: out.moved.join(", "),
        server: server?.name ?? "its server",
        app: app.name,
      }),
      "Deplo",
      appId,
      app.teamId,
    );
  }
  return out;
}

/**
 * Points the address records Deplo made at where the App answers now. One still on a right address is left alone
 * and costs no Cloudflare call. `left` is an address its server has just lost.
 */
export async function followAppAddress(
  appId: string,
  left?: string,
): Promise<Followed> {
  const out: Followed = { moved: [], problems: [] };
  if (await instanceFrozen()) return out;
  const app = await loadAppGraph(appId);
  if (!app?.serverId) return out;
  const rows = await getDb()
    .select({
      id: domains.id,
      name: domains.name,
      proxied: domains.proxied,
      providerId: domainDnsRecords.providerId,
      recordId: domainDnsRecords.recordId,
      address: domainDnsRecords.address,
    })
    .from(domains)
    .innerJoin(domainDnsRecords, eq(domainDnsRecords.domainId, domains.id))
    .where(
      and(
        eq(domains.appId, appId),
        // Its tunnel's row goes with the server it was on: still a tunnel's, which followAppServer moves.
        sql`${domains.tunnel} is not true`,
        isNull(domainDnsRecords.tunnelId),
        eq(domainDnsRecords.created, true),
      ),
    );
  if (rows.length === 0) return out;
  const now = await appServerAddresses(appId);
  // An address given to a team is on the server too, and is never where another App's name goes.
  const given = now.server ? [] : await everGivenOn(app.serverId);
  const v4 = now.v4.filter((a) => !given.includes(a));
  const v6 = now.v6.filter((a) => !given.includes(a));
  const right = new Set([...v4, ...v6]);
  for (const d of rows) {
    if (d.address && right.has(d.address)) continue;
    if ((await hostnameOwner(d.name))?.id !== d.id) continue;
    try {
      await withKeyedLock(`domain:${d.name}`, async () => {
        const provider = await loadProviderSecret(d.providerId);
        let was = d.address;
        if (!was) {
          // From before Deplo kept the address: read off the record, and one a person has since changed is theirs.
          const at = provider && (await recordAddress(provider, d));
          if (!at) return;
          if (right.has(at)) {
            await getDb()
              .update(domainDnsRecords)
              .set({ address: at })
              .where(eq(domainDnsRecords.domainId, d.id));
            return;
          }
          const ours =
            at === left ||
            given.includes(at) ||
            (await deploRecordTargets()).has(at);
          if (!ours) return;
          was = at;
        }
        if (!provider)
          throw new Error("its Cloudflare connection is gone from Deplo");
        const pointed = await cloudflare.pointAtAddress(
          provider.token,
          provider.zoneId,
          d.name,
          { v4: v4[0] ?? null, v6: v6[0] ?? null },
          RECORD_COMMENT,
          {
            proxied: d.proxied === true,
            // By address too: a try that failed halfway put the record back under a new id.
            ours: (r) =>
              r.id === d.recordId || canonicalHost(r.content) === was,
          },
        );
        if (!pointed) return;
        await getDb()
          .update(domainDnsRecords)
          .set({
            zoneId: provider.zoneId,
            recordId: pointed.id,
            address: v4[0] ?? v6[0],
          })
          .where(eq(domainDnsRecords.domainId, d.id));
        await alignSharedRecords(d.id);
        out.moved.push(d.name);
      });
    } catch (e) {
      out.problems.push(`${d.name} (${messageOf(e)})`);
    }
  }
  return out;
}

async function recordAddress(
  provider: ProviderSecret,
  d: { name: string; recordId: string },
): Promise<string | null> {
  const records = await cloudflare.dnsRecords(
    provider.token,
    provider.zoneId,
    d.name,
  );
  const held = records.find((r) => r.id === d.recordId);
  return held ? canonicalHost(held.content) : null;
}

/** After a server's own address, or a team's on it, changed. Best effort: each App's next deploy tries again. */
export async function followServerRecords(
  serverId: string,
  opts: { teamId?: string; left?: string } = {},
): Promise<void> {
  const rows = await getDb()
    .selectDistinct({ appId: domains.appId })
    .from(domains)
    .innerJoin(domainDnsRecords, eq(domainDnsRecords.domainId, domains.id))
    .innerJoin(apps, eq(apps.id, domains.appId))
    .where(
      and(
        eq(apps.serverId, serverId),
        opts.teamId ? eq(apps.teamId, opts.teamId) : undefined,
      ),
    );
  for (const { appId } of rows) {
    const { problems } = await followAppAddress(appId, opts.left).catch(
      (e) => ({ problems: [messageOf(e)] }),
    );
    for (const p of problems) console.warn(`[deplo] DNS of ${appId}: ${p}`);
  }
}

// Null when the hostname already points at that server's tunnel, or its connector is not connected yet.
async function pointAtServer(
  d: Held,
  serverId: string,
  waitMs: number,
): Promise<{ rerouteApps: string[] } | null> {
  const [current] = d.tunnelId
    ? await getDb()
        .select({
          serverId: dnsProviderTunnels.serverId,
          providerId: dnsProviderTunnels.providerId,
        })
        .from(dnsProviderTunnels)
        .where(eq(dnsProviderTunnels.id, d.tunnelId))
    : [];
  if (current?.serverId === serverId && current.providerId === d.providerId)
    return null;
  const provider = await loadProviderSecret(d.providerId);
  if (!provider)
    throw new Error("its Cloudflare connection is gone from Deplo");

  const tunnel = await ensureServerTunnel(provider, serverId, d.name);
  // A tunnel nobody runs yet answers nobody: the hostname stays where it is until the connector is up.
  if (!(await waitForConnector(provider, tunnel.tunnelId, waitMs))) {
    await syncTunnelIngress(provider, tunnel).catch(() => {});
    return null;
  }
  const targets = await deploRecordTargets();
  let pointed: cloudflare.PointedRecord;
  try {
    pointed = await cloudflare.pointAtTunnel(
      provider.token,
      provider.zoneId,
      d.name,
      tunnel.tunnelId,
      // Deplo's own record, or one that points at a server or a tunnel of this Deplo.
      (r) => r.id === d.recordId || targets.has(r.content.toLowerCase()),
      RECORD_COMMENT,
    );
  } catch (e) {
    await syncTunnelIngress(provider, tunnel).catch(() => {});
    throw e;
  }
  await getDb()
    .update(domainDnsRecords)
    .set({
      zoneId: provider.zoneId,
      recordId: pointed.id,
      tunnelId: tunnel.id,
      address: null,
      created: pointed.created || d.created,
    })
    .where(eq(domainDnsRecords.domainId, d.id));
  const shared = await alignSharedRecords(d.id);
  const stale = new Set([d.tunnelId, ...shared.oldTunnels]);
  stale.delete(tunnel.id);
  for (const id of stale) if (id) await resyncServerTunnel(id);
  await resyncServerTunnel(tunnel.id);
  return { rerouteApps: shared.rerouteApps };
}

/**
 * The sweep: every tunnel hostname points at the server its App runs on, and every tunnel routes exactly as
 * Deplo derives it - to the proxy by name, never an address. Normally there is nothing to do.
 */
export async function reconcileTunnelDomains(): Promise<void> {
  if (await instanceFrozen()) return;
  const owners = await getDb()
    .selectDistinct({ appId: domains.appId })
    .from(domains)
    .innerJoin(domainDnsRecords, eq(domainDnsRecords.domainId, domains.id))
    .where(eq(domains.tunnel, true));
  for (const { appId } of owners) {
    const { problems } = await followAppServer(appId).catch((e) => ({
      moved: [],
      problems: [messageOf(e)],
    }));
    for (const p of problems) console.warn(`[tunnel] ${appId}: ${p}`);
  }
  const healed = await healServerTunnelIngress();
  if (healed > 0)
    console.log(
      `[deplo] put back the routes of ${healed} Cloudflare Tunnel(s)`,
    );
}
