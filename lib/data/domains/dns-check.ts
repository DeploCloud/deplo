import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { userError } from "../../i18n/user-error";
import { dispatchAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import {
  classifyDnsRecords,
  isRoutableDomain,
  type DnsTargets,
  type DomainDnsClass,
  type StrayRecord,
} from "../../deploy/cloudflare";
import { loadDomain, loadAppGraph } from "../app-graph-load";
import { hasAppCapability, requireAppCapability } from "../node-access";
import { serverAnswers } from "../../infra/agent-link/registry";
import { getServerById } from "../servers/roster";
import { serverDnsAddresses } from "../servers/addresses";
import { appAddresses } from "../ip-pool/binding";
import { parseHostAddress } from "../../host-address";
import type { Domain } from "../../types/domain";
import { syncProductionUrl } from "./primary-domain";
import {
  certProviderForCloudflare,
  recordCertificateSwitch,
} from "./cloudflare-mode";
import { certProviderForDnsWithinQuota } from "./letsencrypt-quota";
import { resolveAtSource } from "./dns-resolve";
import { generatedDomainZone } from "../instance-settings/generated-zone";

export {
  __resetDnsResolve4ForTest,
  __setDnsResolve4ForTest,
  __setDnsResolve6ForTest,
} from "./dns-resolve";

export interface AppDnsTargets extends DnsTargets {
  // Set when the App has an address of its own: a name in the instance's zone may still point here.
  server?: DnsTargets;
}

export async function appServerAddresses(
  appId: string,
): Promise<AppDnsTargets> {
  const project = await loadAppGraph(appId);
  const server = project?.serverId
    ? await getServerById(project.serverId)
    : null;
  // An App with its own address answers only there: another of the server's is a wrong record.
  const own = project?.serverId ? await appAddresses(project) : [];
  if (own.length > 0)
    return {
      v4: own.filter((a) => parseHostAddress(a)?.kind === "ipv4"),
      v6: own.filter((a) => parseHostAddress(a)?.kind === "ipv6"),
      v6Known: true,
      server: await serverDnsAddresses(server),
    };
  return serverDnsAddresses(server);
}

// The zone's wildcard record is the provider's, aimed at the server: the customer cannot point it at their address.
async function targetsFor(
  name: string,
  targets: AppDnsTargets,
): Promise<DnsTargets> {
  const zone = targets.server ? await generatedDomainZone() : null;
  if (!zone || !targets.server || !name.endsWith(`.${zone}`)) return targets;
  const { server } = targets;
  return {
    v4: [...new Set([...targets.v4, ...server.v4])],
    v6: [...new Set([...targets.v6, ...server.v6])],
    v6Known: server.v6Known,
  };
}

export interface DomainDnsCheck {
  status: "pending" | DomainDnsClass;
  stray: StrayRecord | null;
}

/** What the domain's own name servers say of it; null when they could not be asked, which is no verdict. */
export async function inspectDomainDns(
  name: string,
  targets: AppDnsTargets,
): Promise<DomainDnsCheck | null> {
  const found = await resolveAtSource(name);
  if (!found) return null;
  const { a, aaaa } = found;
  if (a.length === 0 && aaaa.length === 0)
    return { status: "pending", stray: null };
  return classifyDnsRecords({ a, aaaa }, await targetsFor(name, targets));
}

export async function checkDomainDns(
  name: string,
  targets: AppDnsTargets,
): Promise<"pending" | DomainDnsClass> {
  return (await inspectDomainDns(name, targets))?.status ?? "pending";
}

export interface DomainDnsHints {
  serverIpv6: string | null;
  strays: Record<string, StrayRecord>;
}

// Read live for the rows that show a DNS problem: the IPv6 to point an AAAA at, and the record that is wrong.
export async function domainDnsHints(
  appId: string,
  domains: Pick<Domain, "id" | "name" | "status" | "proxied">[],
): Promise<DomainDnsHints> {
  const open = domains.filter(
    (d) =>
      !d.proxied && (d.status === "misconfigured" || d.status === "pending"),
  );
  if (open.length === 0 || !(await hasAppCapability(appId, "view")))
    return { serverIpv6: null, strays: {} };
  const targets = await appServerAddresses(appId);
  const strays: Record<string, StrayRecord> = {};
  await Promise.all(
    open
      .filter((d) => d.status === "misconfigured")
      .map(async (d) => {
        const stray = (await inspectDomainDns(d.name, targets))?.stray;
        if (stray) strays[d.id] = stray;
      }),
  );
  return { serverIpv6: targets.v6[0] ?? null, strays };
}

export async function verifyDomain(
  id: string,
): Promise<Domain & { statusChanged: boolean }> {
  const dom = await loadDomain(id);
  if (!dom) throw userError("notFound");
  const { membership } = await requireAppCapability(
    dom.appId,
    "manage_domains",
  );

  const status = await checkDomainDns(
    dom.name,
    await appServerAddresses(dom.appId),
  );
  // A check only ever adds a route: a domain served until now keeps it, whatever the DNS says.
  const ssl =
    dom.ssl ||
    isRoutableDomain(dom) ||
    isRoutableDomain({ status, proxied: dom.proxied });
  // Already routed behind Cloudflare: what it does to the live route decides, not the DNS alone.
  const probed =
    dom.status === "cloudflare" && status === "cloudflare" && !dom.tunnel
      ? await certProviderForCloudflare(dom, membership.teamId)
      : null;
  const certProvider = probed
    ? probed.certProvider
    : await certProviderForDnsWithinQuota(
        membership.teamId,
        status,
        dom.certProvider,
      );
  const providerChanged = certProvider !== dom.certProvider;
  const statusChanged =
    status !== dom.status || ssl !== dom.ssl || providerChanged;

  const updated = await getDb()
    .update(domainsTable)
    .set({ status, ssl, ...(providerChanged ? { certProvider } : {}) })
    .where(
      and(
        eq(domainsTable.id, id),
        eq(domainsTable.name, dom.name),
        sql`${domainsTable.proxied} is not distinct from ${dom.proxied ?? null}`,
        sql`${domainsTable.certProvider} is not distinct from ${dom.certProvider ?? null}`,
      ),
    )
    .returning();
  if (updated.length === 0) {
    // Edited while the DNS answered: this verdict is about the domain as it was.
    const current = await loadDomain(id);
    if (!current) throw userError("notFound");
    return { ...current, statusChanged: false };
  }
  if (providerChanged) await syncProductionUrl(dom.appId);
  if (probed && providerChanged)
    await recordCertificateSwitch(
      dom.name,
      certProvider,
      probed.mode,
      "Deplo",
      dom.appId,
    );
  return { ...dom, status, ssl, certProvider, statusChanged };
}

export async function sweepDomainDns(): Promise<void> {
  const db = getDb();
  const rows = await db
    .select({
      id: domainsTable.id,
      name: domainsTable.name,
      appId: domainsTable.appId,
      teamId: appsTable.teamId,
      slug: appsTable.slug,
      appName: appsTable.name,
      proxied: domainsTable.proxied,
      serverId: appsTable.serverId,
    })
    .from(domainsTable)
    .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId))
    .where(eq(domainsTable.status, "valid"));

  const targets = new Map<string, Promise<AppDnsTargets>>();
  for (const row of rows) {
    // A server that is off cannot say all its addresses, so nothing can be called wrong.
    if (row.proxied || serverAnswers(row.serverId) === false) continue;
    try {
      if (!targets.has(row.appId))
        targets.set(row.appId, appServerAddresses(row.appId));
      const seen = await inspectDomainDns(
        row.name,
        await targets.get(row.appId)!,
      );
      if (!seen || seen.status === "valid") continue;
      const { status, stray } = seen;
      // The warning only: `ssl` keeps the route of a domain that served (ADR-0049).
      const flipped = await db
        .update(domainsTable)
        .set({ status, ssl: true })
        .where(
          and(
            eq(domainsTable.id, row.id),
            eq(domainsTable.name, row.name),
            sql`${domainsTable.proxied} is not true`,
          ),
        )
        .returning({ id: domainsTable.id });
      // Cloudflare's proxy in front of it is not a domain that points elsewhere.
      if (flipped.length === 0 || status === "cloudflare") continue;
      dispatchAlert({
        teamId: row.teamId,
        key: "domain_dns_drift",
        dedupe: { id: `dns:${row.id}`, state: status },
        ...localized((t) => ({
          title: t("domains.drift.title", { name: row.name }),
          body:
            status === "pending"
              ? t("domains.drift.pending")
              : stray
                ? t("domains.drift.stray", {
                    type: stray.type,
                    address: stray.address,
                    app: row.appName,
                  })
                : t("domains.drift.elsewhere", { app: row.appName }),
        })),
        path: `/apps/${row.slug}`,
        appId: row.appId,
      });
    } catch (e) {
      console.warn(`[deplo] dns sweep failed for ${row.name}:`, e);
    }
  }
}
