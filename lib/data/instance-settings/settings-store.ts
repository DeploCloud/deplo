import "server-only";

import { randomUUID } from "node:crypto";

import { cache } from "@/lib/request-cache";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";

import { getDb } from "../../db/client";
import { users } from "../../db/schema/control-plane/identity";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { actorName } from "../../auth/current-user";
import { nowIso } from "../../ids";
import {
  DEFAULT_LOG_RANGE_DAYS,
  MAX_LOG_RANGE_DAYS,
  MIN_LOG_RANGE_DAYS,
  DEFAULT_DEPLOYMENTS_KEPT,
  MAX_DEPLOYMENTS_KEPT,
  MIN_DEPLOYMENTS_KEPT,
} from "../../types/deployment";
import {
  DEFAULT_ACTIVITY_KEEP_DAYS,
  MAX_ACTIVITY_KEEP_DAYS,
  MIN_ACTIVITY_KEEP_DAYS,
} from "../../types/activity";
import { clampInt } from "../docker-cleanup/policy";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import {
  requestOrigin,
  resolvePublicBaseUrl,
  setStoredPublicBaseUrl,
} from "../../public-url";
import {
  instanceHost,
  isDeploHostServer,
  isLoopbackIp,
  isWildcardIp,
} from "../../deploy/domains";
import { canonicalHost } from "../../host-address";
import { DEPLO_VERSION, RUNNING_BUILD } from "../../version";
import { serverLabel } from "../../utils";
import { recordActivity } from "../activity";
import { instanceOwnerUserId } from "../instance-owner";
import { panelTunnelHostname } from "./panel-tunnel-store";
import {
  DEFAULT_LOCALE,
  LOCALE_NAMES,
  asLocale,
  type Locale,
} from "../../i18n/locales";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

export const SETTINGS_ID = "default";

export type PanelAddressSource = "stored" | "environment" | "request";

export type InstanceSettings = {
  panelUrl: string;
  panelUrlSource: PanelAddressSource;
  storedPanelUrl: string | null;
  panelFallbackUrl: string | null;
  panelFallbackDisabled: boolean;
  defaultLocale: Locale;
  /** The address a Cloudflare Tunnel serves the panel on; null while none does. */
  panelTunnelHostname: string | null;
  deploHostIp: string | null;
  logMaxDays: number;
  deploymentsKept: number;
  activityKeepDays: number;
  usageReportsEnabled: boolean;
  usageReportsForcedOff: boolean;
  usageReportLastSentAt: string | null;
  version: string;
  build: string;
  deploHostId: string | null;
  deploHostName: string | null;
  ownerName: string | null;
  /** The zone new generated App addresses are named in; null is deplo.site. */
  generatedDomainZone: string | null;
};

export const loadSettings = cache(
  async (): Promise<
    {
      panelUrl: string | null;
      logMaxDays: number;
      panelFallbackDisabled: boolean;
      defaultLocale: string;
      generatedDomainZone: string | null;
    } & HistoryRetention
  > => {
    const [row] = await getDb()
      .select({
        panelUrl: instanceSettings.panelUrl,
        logMaxDays: instanceSettings.logMaxDays,
        deploymentsKept: instanceSettings.deploymentsKept,
        activityKeepDays: instanceSettings.activityKeepDays,
        panelFallbackDisabled: instanceSettings.panelFallbackDisabled,
        defaultLocale: instanceSettings.defaultLocale,
        generatedDomainZone: instanceSettings.generatedDomainZone,
      })
      .from(instanceSettings)
      .where(eq(instanceSettings.id, SETTINGS_ID));
    return {
      panelUrl: row?.panelUrl ?? null,
      panelFallbackDisabled: row?.panelFallbackDisabled ?? false,
      defaultLocale: row?.defaultLocale ?? DEFAULT_LOCALE,
      generatedDomainZone: row?.generatedDomainZone ?? null,
      logMaxDays: row?.logMaxDays ?? DEFAULT_LOG_RANGE_DAYS,
      ...clampHistoryRetention({
        deploymentsKept: row?.deploymentsKept ?? DEFAULT_DEPLOYMENTS_KEPT,
        activityKeepDays: row?.activityKeepDays ?? DEFAULT_ACTIVITY_KEEP_DAYS,
      }),
    };
  },
);

export type HistoryRetention = {
  deploymentsKept: number;
  activityKeepDays: number;
};

function clampHistoryRetention(r: HistoryRetention): HistoryRetention {
  return {
    deploymentsKept: clampInt(
      r.deploymentsKept,
      MIN_DEPLOYMENTS_KEPT,
      MAX_DEPLOYMENTS_KEPT,
      DEFAULT_DEPLOYMENTS_KEPT,
    ),
    activityKeepDays: clampInt(
      r.activityKeepDays,
      MIN_ACTIVITY_KEEP_DAYS,
      MAX_ACTIVITY_KEEP_DAYS,
      DEFAULT_ACTIVITY_KEEP_DAYS,
    ),
  };
}

// Ungated on purpose: the maintenance sweep runs with no identity.
export async function historyRetention(): Promise<HistoryRetention> {
  const { deploymentsKept, activityKeepDays } = await loadSettings();
  return { deploymentsKept, activityKeepDays };
}

// Clamped like setLogMaxDays: a value outside the bounds came from an API client.
export async function setHistoryRetention(change: {
  [K in keyof HistoryRetention]?: number | null;
}): Promise<InstanceSettings> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const actor = await actorName();
  const next = clampHistoryRetention({
    ...(await historyRetention()),
    ...Object.fromEntries(Object.entries(change).filter(([, v]) => v != null)),
  });
  const now = nowIso();
  await getDb()
    .insert(instanceSettings)
    .values({ id: SETTINGS_ID, ...next, updatedAt: now })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { ...next, updatedAt: now },
    });
  await recordActivity(
    "instance",
    activityText("instance.historyKept", {
      deployments: String(next.deploymentsKept),
      days: String(next.activityKeepDays),
    }),
    actor,
    null,
    teamId,
  );
  return getInstanceSettings();
}

// Ungated: a signed-out page and a team's channels speak it too.
export async function instanceDefaultLocale(): Promise<Locale> {
  return asLocale((await loadSettings()).defaultLocale) ?? DEFAULT_LOCALE;
}

export async function setDefaultLocale(
  locale: Locale,
): Promise<InstanceSettings> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const actor = await actorName();
  if (!asLocale(locale)) throw userError("locale.unknown");
  const now = nowIso();
  await getDb()
    .insert(instanceSettings)
    .values({ id: SETTINGS_ID, defaultLocale: locale, updatedAt: now })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { defaultLocale: locale, updatedAt: now },
    });
  await recordActivity(
    "instance",
    activityText("instance.defaultLanguage", {
      language: LOCALE_NAMES[locale],
    }),
    actor,
    null,
    teamId,
  );
  return getInstanceSettings();
}

export async function logMaxDays(): Promise<number> {
  const { logMaxDays } = await loadSettings();
  return clampLogMaxDays(logMaxDays);
}

function clampLogMaxDays(days: number): number {
  return Number.isFinite(days)
    ? Math.min(
        MAX_LOG_RANGE_DAYS,
        Math.max(MIN_LOG_RANGE_DAYS, Math.trunc(days)),
      )
    : DEFAULT_LOG_RANGE_DAYS;
}

export async function setLogMaxDays(days: number): Promise<InstanceSettings> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const actor = await actorName();

  const value = clampLogMaxDays(days);
  const now = nowIso();
  await getDb()
    .insert(instanceSettings)
    .values({ id: SETTINGS_ID, logMaxDays: value, updatedAt: now })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { logMaxDays: value, updatedAt: now },
    });

  await recordActivity(
    "instance",
    activityText("instance.logRange", { days: value }),
    actor,
    null,
    teamId,
  );
  return getInstanceSettings();
}

export type UsageReportState = {
  enabled: boolean;
  instanceId: string | null;
  mintedAt: string | null;
  lastSentAt: string | null;
};

// https://consoledonottrack.com - the install-time kill switch, and the only one (ADR-0033).
export function usageReportsForcedOff(env = process.env): boolean {
  const v = env.DO_NOT_TRACK?.trim().toLowerCase();
  return v !== undefined && v !== "" && v !== "0" && v !== "false";
}

export async function usageReportState(): Promise<UsageReportState> {
  const [row] = await getDb()
    .select({
      enabled: instanceSettings.usageReportsEnabled,
      instanceId: instanceSettings.usageInstanceId,
      mintedAt: instanceSettings.usageInstanceIdMintedAt,
      lastSentAt: instanceSettings.usageReportSentAt,
    })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID));
  return {
    enabled: row?.enabled ?? true,
    instanceId: row?.instanceId ?? null,
    mintedAt: row?.mintedAt ?? null,
    lastSentAt: row?.lastSentAt ?? null,
  };
}

// Ungated on purpose: the maintenance sweep runs with no identity and is the only caller.
export async function mintUsageInstanceId(
  now: Date,
): Promise<{ instanceId: string; mintedAt: string }> {
  const instanceId = randomUUID();
  const mintedAt = now.toISOString();
  await getDb()
    .insert(instanceSettings)
    .values({
      id: SETTINGS_ID,
      usageInstanceId: instanceId,
      usageInstanceIdMintedAt: mintedAt,
      updatedAt: mintedAt,
    })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { usageInstanceId: instanceId, usageInstanceIdMintedAt: mintedAt },
    });
  return { instanceId, mintedAt };
}

export async function stampUsageReportSent(now: Date): Promise<void> {
  await getDb()
    .update(instanceSettings)
    .set({ usageReportSentAt: now.toISOString() })
    .where(eq(instanceSettings.id, SETTINGS_ID));
}

export async function setUsageReportsEnabled(
  enabled: boolean,
): Promise<InstanceSettings> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const actor = await actorName();

  const now = nowIso();
  // Off severs the history: the next on mints a fresh id at the first send.
  const patch = enabled
    ? { usageReportsEnabled: true }
    : {
        usageReportsEnabled: false,
        usageInstanceId: null,
        usageInstanceIdMintedAt: null,
      };
  await getDb()
    .insert(instanceSettings)
    .values({ id: SETTINGS_ID, ...patch, updatedAt: now })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { ...patch, updatedAt: now },
    });

  await recordActivity(
    "instance",
    activityText(enabled ? "instance.usageOn" : "instance.usageOff"),
    actor,
    null,
    teamId,
  );
  return getInstanceSettings();
}

export async function instancePublicBaseUrl(h?: Headers): Promise<string> {
  const { panelUrl } = await loadSettings();
  if (!h) {
    try {
      h = await headers();
    } catch {}
  }
  if (h) {
    const { takeoverAwaitsCutover } = await import("../takeover");
    if (await takeoverAwaitsCutover()) {
      const origin = requestOrigin(h);
      if (origin) return origin;
    }
  }
  if (panelUrl) return panelUrl;
  return resolvePublicBaseUrl(h ?? new Headers());
}

export async function deploHostServer() {
  const { listAllServers } = await import("../servers/roster");
  const servers = await listAllServers();
  return servers.find((s) => isDeploHostServer(s)) ?? null;
}

async function instanceOwnerName(): Promise<string | null> {
  const ownerId = await instanceOwnerUserId();
  if (!ownerId) return null;
  const rows = await getDb()
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, ownerId))
    .limit(1);
  return rows[0]?.name ?? null;
}

// A row added by a name says nothing about the machine's address: the machine's own does.
export function reachableHostIp(host: { ip?: string } | null): string | null {
  const own = canonicalHost(host?.ip?.trim());
  const candidate = isWildcardIp(own) ? own : canonicalHost(instanceHost());
  if (!isWildcardIp(candidate)) return null;
  return isLoopbackIp(candidate) ? null : candidate;
}

export async function getInstanceSettings(): Promise<InstanceSettings> {
  await requireInstanceAdmin();
  const {
    panelUrl,
    logMaxDays,
    panelFallbackDisabled,
    deploymentsKept,
    activityKeepDays,
    defaultLocale,
    generatedDomainZone,
  } = await loadSettings();
  const [host, ownerName, usage, tunnelHostname] = await Promise.all([
    deploHostServer(),
    instanceOwnerName(),
    usageReportState(),
    panelTunnelHostname(),
  ]);
  const hostIp = reachableHostIp(host);
  const url = panelUrl ?? (await instancePublicBaseUrl());
  const { panelFallbackUrlNow } = await import("./panel-fallback");

  return {
    panelUrl: url,
    panelFallbackUrl: await panelFallbackUrlNow(url),
    panelFallbackDisabled,
    defaultLocale: asLocale(defaultLocale) ?? DEFAULT_LOCALE,
    panelTunnelHostname: tunnelHostname,
    deploHostIp: hostIp,
    panelUrlSource: panelUrl
      ? "stored"
      : process.env.DEPLO_PUBLIC_URL?.trim()
        ? "environment"
        : "request",
    storedPanelUrl: panelUrl,
    logMaxDays: clampLogMaxDays(logMaxDays),
    deploymentsKept,
    activityKeepDays,
    usageReportsEnabled: usage.enabled,
    usageReportsForcedOff: usageReportsForcedOff(),
    usageReportLastSentAt: usage.lastSentAt,
    version: DEPLO_VERSION,
    build: RUNNING_BUILD,
    deploHostId: host?.id ?? null,
    deploHostName: host ? serverLabel(host) : null,
    ownerName,
    generatedDomainZone,
  };
}

export async function rememberPanelUrl(url: string | null): Promise<void> {
  const now = nowIso();
  await getDb()
    .insert(instanceSettings)
    .values({ id: SETTINGS_ID, panelUrl: url, updatedAt: now })
    .onConflictDoUpdate({
      target: instanceSettings.id,
      set: { panelUrl: url, updatedAt: now },
    });
  setStoredPublicBaseUrl(url);
  const { resetAuth } = await import("../../auth/better-auth");
  resetAuth();
  const { reconcileOAuthResources } =
    await import("../../auth/oauth-resources");
  await reconcileOAuthResources();
}

export async function hydratePublicBaseUrl(): Promise<void> {
  const [row] = await getDb()
    .select({ panelUrl: instanceSettings.panelUrl })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID));
  setStoredPublicBaseUrl(row?.panelUrl ?? null);
}
