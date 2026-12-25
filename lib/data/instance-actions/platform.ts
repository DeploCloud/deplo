import "server-only";

import type { AbuseRow, HostingSettings } from "@deplocloud/sdk/manifest";

import { PRODUCT } from "../../branding/current";
import { composePublishesPorts } from "../../deploy/compose-lint/host-ports";
import { notFound, V1Error } from "../../extensions/host/v1";
import { UserError } from "../../i18n/user-error";
import { publicBaseUrl } from "../../public-url";
import {
  getTemplate,
  listCatalog,
  templateFile,
} from "../../templates/catalog";
import type { ApiTemplate } from "../../templates/types";
import { mapLimit } from "../../utils";
import { brandForEmail } from "../branding/store";
import { networkLogDays, writeNetworkLogDays } from "../hosting/server-setup";
import { generatedDomainZone } from "../instance-settings/generated-zone";
import {
  instanceEmailReady,
  sendInstanceEmail,
} from "../instance-settings/instance-email";
import { readUser } from "../members/user-account";
import {
  type NetworkLogRow,
  runNetworkLogSearch,
} from "../network-logs/search";
import { quotaCpuOvercommit, writeQuotaCpuOvercommit } from "../quotas/quota";
import {
  teamClosureGraceDays,
  writeTeamClosureGraceDays,
} from "../team-lifecycle/closure";
import { requireInstanceBadge } from "./gate";
import type { InstanceRunners } from "./runners";

const EMAIL_OFF = ["instance.email.off", "instance.email.senderMissing"];

export const platformActions: InstanceRunners<
  "templates.read" | "abuse.search" | "email.send" | "hosting.settings.write"
> = {
  "templates.read": async ({ templateSlug }) => {
    requireInstanceBadge("view_servers");
    if (!templateSlug) return templates(await fromCatalog(listCatalog()));
    const one = await fromCatalog(getTemplate(templateSlug));
    if (!one) throw notFound("template");
    return templates([one]);
  },
  "abuse.search": async (query, { actor }) => {
    requireInstanceBadge("view_abuse_logs");
    const found = await runNetworkLogSearch(query, { actor });
    return {
      matches: found.matches.map(({ teamId, appId, since, rows }) => ({
        teamId,
        appId,
        since,
        rows: rows.map(abuseRow),
      })),
      unreachable: found.unreachable.map((s) => s.serverId),
      incomplete: found.incomplete.map((s) => s.serverId),
    };
  },
  "email.send": async (message) => {
    requireInstanceBadge("send_email");
    // Whoever clicked is a user too: nobody else's address is ever written to.
    if (!(await readUser({ email: message.to })))
      throw new V1Error(
        "BAD_INPUT",
        "This address is no user's of this Deplo.",
      );
    try {
      await sendInstanceEmail(message);
    } catch (e) {
      if (e instanceof UserError && EMAIL_OFF.includes(e.key))
        throw new V1Error("UNAVAILABLE", e.message);
      throw e;
    }
    return null;
  },
  "hosting.settings.write": async (input, { actor }) => {
    requireInstanceBadge("manage_instance_settings");
    if (input.op === "write") {
      const { graceDays, connectionLogDays, accessLogDays, cpuOvercommit } =
        input;
      if (graceDays !== undefined)
        await writeTeamClosureGraceDays(graceDays, { actor });
      if (cpuOvercommit !== undefined)
        await writeQuotaCpuOvercommit(cpuOvercommit, { actor });
      if (connectionLogDays !== undefined || accessLogDays !== undefined)
        await writeNetworkLogDays(
          { connections: connectionLogDays, access: accessLogDays },
          { actor },
        );
    }
    return hostingSettings();
  },
};

async function hostingSettings(): Promise<HostingSettings> {
  const [graceDays, logs, cpuOvercommit, brand, zone, emailSet] =
    await Promise.all([
      teamClosureGraceDays(),
      networkLogDays(),
      quotaCpuOvercommit(),
      brandForEmail(),
      generatedDomainZone(),
      instanceEmailReady(),
    ]);
  return {
    graceDays,
    connectionLogDays: logs.connections,
    accessLogDays: logs.access,
    cpuOvercommit,
    panelUrl: publicBaseUrl() ?? "",
    brandSet: brand.state.name !== PRODUCT || brand.state.hasImage,
    appsZoneSet: zone !== null,
    emailSet,
  };
}

function abuseRow(r: NetworkLogRow): AbuseRow {
  if (r.protocol !== undefined)
    return {
      kind: "connection",
      at: r.at,
      protocol: r.protocol,
      sourceIp: r.sourceIp ?? "",
      sourcePort: r.sourcePort ?? 0,
      destinationIp: r.destinationIp ?? "",
      destinationPort: r.destinationPort ?? 0,
      egressIp: r.egressIp ?? "",
    };
  return {
    kind: "visit",
    at: r.at,
    host: r.host ?? "",
    method: r.method ?? "",
    path: r.path ?? "",
    status: r.status ?? 0,
    clientIp: r.visitorIp ?? "",
  };
}

const fromCatalog = <T>(read: Promise<T>): Promise<T> =>
  read.catch((e) => {
    console.warn("[extensions] the template catalog did not answer:", e);
    throw new V1Error("UNAVAILABLE", "The template catalog did not answer.");
  });

const PORTS_TTL_MS = 60 * 60_000;
const COMPOSE_READS = 16;
// The catalog lists no ports, and one compose file each is hundreds of reads: a retry goes on from here.
const ports = new Map<string, { at: number; publishes: boolean }>();

async function publishesPorts(path: string, slug: string): Promise<boolean> {
  const known = ports.get(path);
  if (known && Date.now() - known.at < PORTS_TTL_MS) return known.publishes;
  const publishes = composePublishesPorts(await templateFile(path, slug));
  ports.set(path, { at: Date.now(), publishes });
  return publishes;
}

async function templates(
  list: Pick<ApiTemplate, "slug" | "name" | "variants">[],
) {
  const files = list.flatMap((t) =>
    t.variants.map((v) => ({ slug: t.slug, path: v.files.compose })),
  );
  const published = new Map<string, boolean>();
  await fromCatalog(
    mapLimit(files, COMPOSE_READS, async ({ slug, path }) => {
      published.set(path, await publishesPorts(path, slug));
    }),
  );
  return list.map((t) => ({
    slug: t.slug,
    name: t.name,
    variants: t.variants.map((v) => ({
      slug: v.slug,
      name: v.name,
      publishesPorts: published.get(v.files.compose)!,
      inputs: v.inputs.map(({ env, label, help, secret }) => ({
        env,
        label,
        help,
        secret,
      })),
    })),
  }));
}
