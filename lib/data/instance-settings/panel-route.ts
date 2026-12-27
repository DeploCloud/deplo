import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { instanceSettings } from "../../db/schema/control-plane/instance";
import { actorName } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import {
  DEFAULT_PANEL_TARGET,
  panelRoute,
  stackCertResolver,
  withPanelRoute,
  type PanelRoute,
} from "../../deploy/traefik-stack";
import { HOST_GATEWAY_ALIAS } from "../../deploy/host-gateway";
import {
  isPanelFallbackHost,
  panelFallbackHost,
  runsInContainer,
  servesOwnCertificate,
} from "../../deploy/domains";
import { recordActivity } from "../activity";
import {
  SETTINGS_ID,
  deploHostServer,
  getInstanceSettings,
  instancePublicBaseUrl,
  loadSettings,
  rememberPanelUrl,
  type InstanceSettings,
} from "./settings-store";
import {
  hostOf,
  noRouteReason,
  normalizePanelUrl,
  schemeOf,
} from "./panel-address";
import { passkeysBoundToThisAddress } from "./panel-address-impact";
import { forgetRoutedFallback, rememberRoutedFallback } from "./panel-fallback";
import {
  loadPanelTunnel,
  panelTunnelHostname,
  retirePanelTunnel,
} from "./panel-tunnel-store";
import { withPanelTunnel } from "../../deploy/panel-tunnel-stack";
import { whilePanelAddressesChange } from "../servers/link-addresses";
import { panelHostPort } from "../servers/panel-address";
import { instanceFrozen } from "../deplo-move/freeze";
import { waitForLink } from "../../infra/agent-link/registry";
import { LINK_SETTLE_MS } from "../../infra/agent-link/protocol";
import {
  panelCertificateTrusted,
  probePanel,
  probeUntilAnswers,
  type PanelReachability,
} from "./panel-probe";
import { currentLocale } from "../../i18n/request-locale";
import {
  translateError,
  UserError,
  userError,
  type ErrorKey,
} from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";

// Read on screen in the reader's language; API tokens and MCP get English.
export const say = (key: ErrorKey) => translateError(currentLocale(), key);

export type PanelHttps = {
  domain: string | null;
  fallbackDomain: string | null;
  enabled: boolean;
  certificateTrusted: boolean | null;
  provider: string | null;
  unavailable: string | null;
};

export async function requireDeploHost() {
  const host = await deploHostServer();
  if (!host) throw userError("instance.panel.noDeploHost");
  return host;
}

export async function currentPanelRoute(yaml: string): Promise<PanelRoute> {
  return panelRoute(yaml) ?? (await adoptPanelRoute(yaml));
}

async function applyPanelRoute(
  hostId: string,
  currentYaml: string,
  next: PanelRoute,
  refusal: ErrorKey,
): Promise<void> {
  const { applyTraefikConfig } =
    await import("../../infra/agent-client/host-ops");
  try {
    const res = await applyTraefikConfig(hostId, {
      composeYaml: withPanelRoute(currentYaml, next),
    });
    if (!res.ok) throw res.error ? new Error(res.error) : userError(refusal);
  } catch (e) {
    forgetRoutedFallback();
    throw e;
  }
  rememberRoutedFallback(next.fallbackDomain);
}

export async function setPanelUrl(
  input: string | null,
): Promise<InstanceSettings> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const actor = await actorName();
  if (await panelTunnelHostname())
    throw userError("instance.tunnel.servesPanel");

  const url =
    input === null || input.trim() === ""
      ? null
      : await withRoutedScheme(normalizePanelUrl(input));
  const current = await instancePublicBaseUrl();
  // Counted before the write: rpId derives from the address, so afterwards there is no way to say what it invalidated.
  const lostPasskeys =
    url !== null &&
    (hostOf(url) !== hostOf(current) || schemeOf(url) !== schemeOf(current))
      ? await passkeysBoundToThisAddress()
      : 0;
  // The routing moves FIRST and throws if it could not: an address nothing routes to breaks every install command on this page.
  await whilePanelAddressesChange({ url: url ?? undefined }, async () => {
    if (url) await movePanelRoute(url);
    await rememberPanelUrl(url);
  });

  await recordActivity(
    "instance",
    url
      ? activityText("instance.panelAddress", { url, passkeys: lostPasskeys })
      : activityText("instance.panelAddressCleared"),
    actor,
    null,
    teamId,
  );
  return getInstanceSettings();
}

// The HTTPS switch owns the scheme: a new address never turns it off on the way.
export async function withRoutedScheme(url: string): Promise<string> {
  const host = await deploHostServer();
  if (!host) return url;
  const { fetchHostInfo } = await import("../../infra/agent-client/host-ops");
  let yaml: string;
  try {
    yaml = (await fetchHostInfo(host.id)).traefikComposeYaml;
  } catch {
    return url;
  }
  const route = yaml ? panelRoute(yaml) : null;
  if (!route) return url;
  return `${route.https ? "https" : "http"}://${new URL(url).host}`;
}

async function readPanelHttps(): Promise<PanelHttps> {
  const none = {
    domain: null,
    fallbackDomain: null,
    enabled: false,
    provider: null,
    certificateTrusted: null,
  };
  const host = await deploHostServer();
  if (!host)
    return {
      ...none,
      unavailable: say("instance.panel.noDeploHost"),
    };
  try {
    const { fetchHostInfo } = await import("../../infra/agent-client/host-ops");
    const info = await fetchHostInfo(host.id);
    if (!info.traefikComposeYaml)
      return {
        ...none,
        unavailable: say("instance.panel.noProxy"),
      };
    const route = panelRoute(info.traefikComposeYaml);
    if (!route) {
      const url = await instancePublicBaseUrl();
      const reason = noRouteReason(url, currentLocale());
      if (reason !== null) return { ...none, unavailable: reason };
      return {
        ...none,
        domain: new URL(url).hostname,
        enabled: url.startsWith("https://"),
        certificateTrusted: await panelCertificateTrusted(url),
        unavailable: null,
      };
    }
    rememberRoutedFallback(route.fallbackDomain);
    const tunneled = (await panelTunnelHostname()) !== null;
    return {
      domain: route.domain,
      fallbackDomain: route.fallbackDomain,
      enabled: route.https,
      provider:
        route.https && !servesOwnCertificate(route.domain)
          ? route.certResolver
          : null,
      certificateTrusted: route.https
        ? await panelCertificateTrusted(await instancePublicBaseUrl())
        : null,
      unavailable: tunneled ? say("instance.tunnel.servesHttps") : null,
    };
  } catch (e) {
    return {
      ...none,
      unavailable:
        e instanceof UserError
          ? e.localized
          : e instanceof Error
            ? e.message
            : String(e),
    };
  }
}

export async function getPanelHttps(): Promise<PanelHttps> {
  await requireInstanceAdmin();
  return readPanelHttps();
}

export async function setPanelHttps(enabled: boolean): Promise<PanelHttps> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const actor = await actorName();

  const host = await requireDeploHost();
  if (await panelTunnelHostname())
    throw userError("instance.tunnel.servesHttps");

  const lostPasskeys = enabled ? 0 : await passkeysBoundToThisAddress();

  const { fetchHostInfo, withTraefikStackLock } =
    await import("../../infra/agent-client/host-ops");
  const moved = await withTraefikStackLock(host.id, async () => {
    const info = await fetchHostInfo(host.id);
    const current = await currentPanelRoute(info.traefikComposeYaml);
    if (current.https === enabled) return null;

    const next: PanelRoute = {
      ...current,
      fallbackDomain: await panelBackupDomain(current),
      https: enabled,
      certResolver: enabled ? stackCertResolver(info.traefikComposeYaml) : null,
    };
    const url = `${enabled ? "https" : "http"}://${next.domain}`;
    await whilePanelAddressesChange({ url }, async () => {
      await applyPanelRoute(
        host.id,
        info.traefikComposeYaml,
        next,
        "instance.panel.routeRefused",
      );
      await rememberPanelUrl(url);
    });
    return next;
  });

  if (moved) {
    await recordActivity(
      "instance",
      activityText("instance.panelMoved", {
        url: `${enabled ? "https" : "http"}://${moved.domain}`,
        passkeys: lostPasskeys,
      }),
      actor,
      null,
      teamId,
    );
  }
  return readPanelHttps();
}

export async function panelBackupDomain(
  current: PanelRoute,
): Promise<string | null> {
  if ((await loadSettings()).panelFallbackDisabled) return null;
  return current.fallbackDomain ?? panelFallbackHost();
}

export async function setPanelFallback(
  enabled: boolean,
): Promise<InstanceSettings> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const actor = await actorName();

  const host = await requireDeploHost();

  const { fetchHostInfo, withTraefikStackLock } =
    await import("../../infra/agent-client/host-ops");
  await whilePanelAddressesChange({ fallbackOff: !enabled }, async () => {
    await withTraefikStackLock(host.id, async () => {
      const info = await fetchHostInfo(host.id);
      const current = await currentPanelRoute(info.traefikComposeYaml);
      if (!enabled && isPanelFallbackHost(current.domain))
        throw userError("instance.panel.fallbackInUse", {
          domain: current.domain,
        });
      const next: PanelRoute = {
        ...current,
        fallbackDomain: enabled ? panelFallbackHost() : null,
      };
      if (next.fallbackDomain === current.fallbackDomain) return;
      await applyPanelRoute(
        host.id,
        info.traefikComposeYaml,
        next,
        "instance.panel.routeRefused",
      );
    });

    const now = nowIso();
    await getDb()
      .insert(instanceSettings)
      .values({
        id: SETTINGS_ID,
        panelFallbackDisabled: !enabled,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: instanceSettings.id,
        set: { panelFallbackDisabled: !enabled, updatedAt: now },
      });
  });

  await recordActivity(
    "instance",
    enabled
      ? activityText("instance.panelBackupOn", {
          host: panelFallbackHost() ?? "",
        })
      : activityText("instance.panelBackupOff"),
    actor,
    null,
    teamId,
  );
  return getInstanceSettings();
}

async function adoptPanelRoute(currentYaml: string): Promise<PanelRoute> {
  const url = await instancePublicBaseUrl();
  if (noRouteReason(url)) throw userError("instance.panel.notRouted");

  const target = await adoptedPanelTarget();
  if (!target) throw userError("instance.panel.notAdoptable");

  return {
    domain: new URL(url).hostname,
    fallbackDomain: panelFallbackHost(),
    https: url.startsWith("https://"),
    certResolver: url.startsWith("https://")
      ? stackCertResolver(currentYaml)
      : null,
    target,
  };
}

// A panel run as a process on its host answers on loopback, and the proxy reaches it by the gateway name.
async function adoptedPanelTarget(): Promise<string | null> {
  if ((await probePanel(DEFAULT_PANEL_TARGET)).ok) return DEFAULT_PANEL_TARGET;
  if (runsInContainer()) return null;
  const port = panelHostPort();
  if (!(await probePanel(`http://127.0.0.1:${port}`)).ok) return null;
  return `http://${HOST_GATEWAY_ALIAS}:${port}`;
}

async function movePanelRoute(url: string): Promise<void> {
  const host = await deploHostServer();
  if (!host) return;

  const { fetchHostInfo, withTraefikStackLock } =
    await import("../../infra/agent-client/host-ops");
  const parsed = new URL(url);
  const domain = parsed.hostname;
  const https = parsed.protocol === "https:";

  await withTraefikStackLock(host.id, async () => {
    let currentYaml: string;
    try {
      currentYaml = (await fetchHostInfo(host.id)).traefikComposeYaml;
    } catch (e) {
      if (!host.agent?.certFingerprint) return;
      throw e;
    }
    const current = currentYaml ? panelRoute(currentYaml) : null;
    if (!current || (current.domain === domain && current.https === https))
      return;

    await moveWithRollback({
      from: current,
      to: {
        ...current,
        domain,
        fallbackDomain: await panelBackupDomain(current),
        https,
        certResolver: https ? stackCertResolver(currentYaml) : null,
      },
      apply: async (route) => {
        await applyPanelRoute(
          host.id,
          currentYaml,
          route,
          "instance.panel.newAddressRefused",
        );
      },
      probe: () => probeUntilAnswers(url),
    });
  });
}

/**
 * The move `deplo recover panel-address` left (scripts/recover.ts), made at start over the link
 * the Deplo host's agent opens over loopback, which a broken public address never touches.
 * Returns the panel's new address, or null when nothing was asked.
 */
export async function applyRecoveredPanelAddress(): Promise<string | null> {
  const [asked] = await getDb()
    .select({
      domain: instanceSettings.panelMoveDomain,
      https: instanceSettings.panelMoveHttps,
    })
    .from(instanceSettings)
    .where(eq(instanceSettings.id, SETTINGS_ID));
  if (!asked?.domain || (await instanceFrozen())) return null;
  const domain = asked.domain;
  const host = await requireDeploHost();
  // A tunnel serves one name: a recovery onto any other turns it off.
  const tunnel = await loadPanelTunnel();
  const keepsTunnel = tunnel?.hostname === domain;
  // Right after a restart, the host's agent is still on its way back.
  await waitForLink(host.id, LINK_SETTLE_MS);

  const { fetchHostInfo, withTraefikStackLock } =
    await import("../../infra/agent-client/host-ops");
  const url = await withTraefikStackLock(host.id, async () => {
    const yaml = (await fetchHostInfo(host.id)).traefikComposeYaml;
    const current = yaml ? panelRoute(yaml) : null;
    // Asked of a panel Deplo does not route: nothing will ever make this move.
    if (!current) return null;
    const https = keepsTunnel || (asked.https ?? current.https);
    const next: PanelRoute = {
      ...current,
      domain,
      https,
      certResolver:
        https && !keepsTunnel
          ? (current.certResolver ?? stackCertResolver(yaml))
          : null,
    };
    const url = `${https ? "https" : "http"}://${domain}`;
    await whilePanelAddressesChange({ url }, async () => {
      await applyPanelRoute(
        host.id,
        tunnel && !keepsTunnel ? withPanelTunnel(yaml, null) : yaml,
        next,
        "instance.panel.newAddressRefused",
      );
      await rememberPanelUrl(url);
    });
    return url;
  });
  const dropsTunnel = !!url && !!tunnel && !keepsTunnel;

  const now = nowIso();
  const set = {
    panelMoveDomain: null,
    panelMoveHttps: null,
    updatedAt: now,
    ...(url && isPanelFallbackHost(domain)
      ? { panelFallbackDisabled: false }
      : {}),
    ...(dropsTunnel
      ? {
          panelTunnelHostname: null,
          panelTunnelAccountId: null,
          panelTunnelZoneId: null,
          panelTunnelId: null,
          panelTunnelDnsRecordId: null,
          panelTunnelApiTokenEnc: null,
        }
      : {}),
  };
  await getDb()
    .update(instanceSettings)
    .set(set)
    .where(eq(instanceSettings.id, SETTINGS_ID));
  if (!url) {
    console.error(
      `[deplo] deplo recover asked to move the panel to ${domain}, but ${host.name} does not publish it through a route Deplo manages.`,
    );
    return null;
  }
  const left =
    dropsTunnel && tunnel ? await retirePanelTunnel(tunnel, null) : null;
  await recordActivity(
    "instance",
    activityText("instance.panelRecovered", {
      url,
      tunnel: dropsTunnel ? "off" : "kept",
      warning: left || "none",
    }),
    "Deplo",
  );
  return url;
}

export async function moveWithRollback(opts: {
  from: PanelRoute;
  to: PanelRoute;
  apply: (route: PanelRoute) => Promise<void>;
  probe: () => Promise<PanelReachability>;
}): Promise<void> {
  await opts.apply(opts.to);
  const reached = await opts.probe();
  if (reached.ok) return;
  await opts.apply(opts.from);
  throw userError("instance.panel.stillOn", {
    error: reached.error ?? "",
    address: opts.from.domain,
  });
}
