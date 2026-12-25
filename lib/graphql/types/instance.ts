import { instanceProfile } from "@/lib/data/hosting/profile";
import { builder } from "../builder";
import { LocaleEnum } from "./enums";
import {
  dismissNetworkIsolationNotice,
  retryNetworkIsolationSweep,
} from "@/lib/deploy/network-migration";
import {
  checkPanelDns,
  type PanelDns,
} from "@/lib/data/instance-settings/panel-address";
import {
  getPanelAddressImpact,
  type PanelAddressImpact,
} from "@/lib/data/instance-settings/panel-address-impact";
import {
  getPanelHttps,
  setPanelFallback,
  setPanelHttps,
  setPanelUrl,
  type PanelHttps,
} from "@/lib/data/instance-settings/panel-route";
import {
  disablePanelTunnel,
  getPanelTunnel,
  replacePanelTunnelToken,
  setPanelTunnel,
  type PanelTunnel,
} from "@/lib/data/instance-settings/panel-tunnel";
import {
  getInstanceSettings,
  setHistoryRetention,
  setDefaultLocale,
  setLogMaxDays,
  setUsageReportsEnabled,
  type InstanceSettings,
} from "@/lib/data/instance-settings/settings-store";
import { markWelcomeSeen } from "@/lib/data/instance-owner";
import { setGeneratedDomainZone } from "@/lib/data/instance-settings/generated-zone";
import {
  previewUsageReport,
  type UsageReportPreview,
} from "@/lib/data/usage-report";

const PanelTunnelStatusEnum = builder.enumType("PanelTunnelStatus", {
  values: ["healthy", "degraded", "down", "inactive", "unknown"] as const,
});
const PanelUrlSourceEnum = builder.enumType("PanelUrlSource", {
  values: ["stored", "environment", "request"] as const,
});

const InstanceProfileEnum = builder.enumType("InstanceProfile", {
  description:
    "standard: a team's own Deplo. hosting: a provider's, hosting its customers. Chosen at install, never changed.",
  values: ["standard", "hosting"] as const,
});

export const InstanceSettingsRef = builder
  .objectRef<InstanceSettings>("InstanceSettings")
  .implement({
    description:
      "Settings that belong to this Deplo instance rather than to a team or a host: the address the panel answers on, and what version it runs.",
    fields: (t) => ({
      profile: t.field({
        type: InstanceProfileEnum,
        description: "Experimental: what this Deplo was installed for.",
        resolve: () => instanceProfile(),
      }),
      panelUrl: t.exposeString("panelUrl", {
        description:
          "The address Deplo uses for itself right now. Every install command, deploy hook URL and invite link is built from it.",
      }),
      defaultLocale: t.field({
        type: LocaleEnum,
        description:
          "The language of everyone who has not chosen one, of pages outside login, and of the team's notification channels.",
        resolve: (x) => x.defaultLocale,
      }),
      generatedDomainZone: t.exposeString("generatedDomainZone", {
        nullable: true,
        description:
          "The domain new generated App addresses are named in (`<app>-<words>.<zone>`), behind a wildcard DNS record the instance's owner points at its server. Null is deplo.site, which needs no DNS. The panel's own backup address stays on deplo.site either way.",
      }),
      logMaxDays: t.exposeInt("logMaxDays", {
        description:
          "How far back the log viewer's time range may reach, in days. Instance-wide because the logs live on the host, which several teams share. It bounds what may be ASKED for and nothing else: docker rotates its json-file logs by size, so no setting here makes the host actually hold that much.",
      }),
      deploymentsKept: t.exposeInt("deploymentsKept", {
        description:
          "How many deployments of each App the automatic cleanup keeps, with their build logs and pictures. Never removes the live deployment, one still running, or one a rollback can go back to.",
      }),
      activityKeepDays: t.exposeInt("activityKeepDays", {
        description:
          "How many days an Activity entry is kept before the automatic cleanup removes it, in every team.",
      }),
      usageReportsEnabled: t.exposeBoolean("usageReportsEnabled", {
        description:
          "Whether this instance sends Deplo one anonymous Usage report a day: versions, counts and feature switches, keyed by a random instance id, never a hostname, address, name or email. On by default; any instance admin may turn it off, and nothing more is sent from that moment.",
      }),
      usageReportsForcedOff: t.exposeBoolean("usageReportsForcedOff", {
        description:
          "True when the install set DO_NOT_TRACK=1, which turns reporting off regardless of the switch above. The switch then shows as disabled with that reason rather than hiding.",
      }),
      usageReportLastSentAt: t.exposeString("usageReportLastSentAt", {
        nullable: true,
        description:
          "When the last Usage report left, or null when none ever has.",
      }),
      panelUrlSource: t.field({
        type: PanelUrlSourceEnum,
        description:
          "`stored` (set here), `environment` (DEPLO_PUBLIC_URL, set at install time) or `request` (derived from the browser's own host, which is a guess).",
        resolve: (x) => x.panelUrlSource,
      }),
      storedPanelUrl: t.exposeString("storedPanelUrl", { nullable: true }),
      panelFallbackUrl: t.exposeString("panelFallbackUrl", {
        nullable: true,
        description:
          "The generated address the panel also answers on, over https (https://deplo-<hexip>.deplo.site). On unless an instance admin turned it off: it is the way back in when the panel's domain, its DNS or its certificate stops working, and it resolves to this server with nothing to set up. Null only when Deplo cannot work out an address of its own that anyone else could reach.",
      }),
      panelTunnelHostname: t.exposeString("panelTunnelHostname", {
        nullable: true,
        description:
          "The address a Cloudflare Tunnel serves the panel on, or null while none does. While one does, the panel's address and its HTTPS are the tunnel's to change.",
      }),
      panelFallbackDisabled: t.exposeBoolean("panelFallbackDisabled", {
        description:
          "Whether that backup address is turned off. It then routes nowhere, and a panel whose domain stops answering is reached again only with `deplo recover panel-address` on the server itself. The address above is what turning it back on would restore.",
      }),
      deploHostIp: t.exposeString("deploHostIp", {
        nullable: true,
        description:
          "The IPv4 an A record for the panel's domain should point at.",
      }),
      version: t.exposeString("version"),
      build: t.exposeString("build", {
        description:
          "The running build as the update log names it: v1.2.3, or v1.2.3 (dev abc1234) when developer mode built it.",
      }),
      deploHostId: t.exposeID("deploHostId", { nullable: true }),
      deploHostName: t.exposeString("deploHostName", { nullable: true }),
    }),
  });

const PanelAddressImpactRef = builder
  .objectRef<PanelAddressImpact>("PanelAddressImpact")
  .implement({
    description:
      "What moving the panel to a given address would break, counted live and instance-wide. Every number is a fact about right now, so a dialog can name what is lost instead of warning in the abstract. Read-only: nothing here changes anything.",
    fields: (t) => ({
      url: t.exposeString("url"),
      currentUrl: t.exposeString("currentUrl"),
      hostChanges: t.exposeBoolean("hostChanges", {
        description:
          "Whether the hostname moves. Everything a browser welds to an origin - passkeys, cookies, push subscriptions - dies on this.",
      }),
      schemeChanges: t.exposeBoolean("schemeChanges"),
      losesHttps: t.exposeBoolean("losesHttps", {
        description:
          "https to http. Browsers that already loaded the panel over https keep refusing plain http on that hostname until the HSTS they remember expires.",
      }),
      panelFallbackUrl: t.exposeString("panelFallbackUrl", { nullable: true }),
      passkeys: t.exposeInt("passkeys"),
      passkeyPeople: t.exposeInt("passkeyPeople"),
      sessions: t.exposeInt("sessions"),
      sessionPeople: t.exposeInt("sessionPeople"),
      deployHooks: t.exposeInt("deployHooks"),
      mcpConnections: t.exposeInt("mcpConnections"),
      registrationLinks: t.exposeInt("registrationLinks"),
      pendingServers: t.exposeInt("pendingServers"),
      pushSubscriptions: t.exposeInt("pushSubscriptions"),
      gitConnections: t.exposeInt("gitConnections", {
        description:
          "Git connections whose webhook is registered against the address the INSTALLER was given, not this setting - so this change does not move them.",
      }),
      githubApps: t.exposeInt("githubApps"),
    }),
  });

const PanelHttpsRef = builder.objectRef<PanelHttps>("PanelHttps").implement({
  description:
    "How the Deplo panel itself is served, read live off the router that publishes it. `unavailable` says why it is not Deplo's to change here - the host is not added as a server, its proxy is not one Deplo installed, or the panel is still published by its own container.",
  fields: (t) => ({
    domain: t.exposeString("domain", {
      nullable: true,
      description:
        "The host the panel's route answers on, as the proxy has it.",
    }),
    fallbackDomain: t.exposeString("fallbackDomain", {
      nullable: true,
      description:
        "The generated host the panel also answers on, or null when that IS the address above.",
    }),
    enabled: t.exposeBoolean("enabled", {
      description:
        "Whether the panel is served over https. False means plain http on :80, and it is an advanced opt-out: the only case for it is a panel no certificate can be issued for, on a network Let's Encrypt cannot reach.",
    }),
    certificateTrusted: t.exposeBoolean("certificateTrusted", {
      nullable: true,
      description:
        "Whether a browser accepts the certificate this address serves. False on the generated host, which no public certificate authority issues for, so the browser warns once. Null when it could not be read, which is not the same as untrusted.",
    }),
    provider: t.exposeString("provider", {
      nullable: true,
      description:
        "The certificate resolver it is ordered from, named as this host names it. Null when https is off, or when this host orders from nobody and serves a certificate you installed.",
    }),
    unavailable: t.exposeString("unavailable", { nullable: true }),
  }),
});

const UsageReportPreviewRef = builder
  .objectRef<UsageReportPreview>("UsageReportPreview")
  .implement({
    description:
      "The Usage report this instance would send right now, built live from the same code that sends it. Nothing stores a sent payload: what is shown here is what leaves.",
    fields: (t) => ({
      json: t.exposeString("json", {
        description: "The whole document, pretty-printed JSON.",
      }),
      instanceId: t.exposeID("instanceId", {
        nullable: true,
        description:
          "The random id the reports are keyed by - quote it to ask Deplo to erase them. Null until the first send mints one; turning the switch off clears it and the next on mints a fresh one.",
      }),
      lastSentAt: t.exposeString("lastSentAt", { nullable: true }),
    }),
  });

builder.queryFields((t) => ({
  usageReport: t.field({
    type: UsageReportPreviewRef,
    authScopes: { instanceAdmin: true },
    description:
      "See what would be sent: the anonymous Usage report as it stands this second. A plain database read that dials nothing.",
    resolve: () => previewUsageReport(),
  }),
  instanceSettings: t.field({
    type: InstanceSettingsRef,
    authScopes: { instanceAdmin: true },
    description:
      "This instance's own settings. A plain database read: it never dials a server, so it answers even when the fleet is down.",
    resolve: () => getInstanceSettings(),
  }),
  panelAddressImpact: t.field({
    type: PanelAddressImpactRef,
    authScopes: { instanceAdmin: true },
    description:
      "What moving the panel to this address would break: passkeys welded to the current hostname, sessions, deploy hooks already pasted into someone's CI, connected AI clients, invite links, servers still waiting for their install command, notification subscriptions. Counted live and instance-wide, and only meaningful when the address actually moves - an unchanged address answers all zeroes. A query, not a mutation: it reads the database and dials nothing.",
    args: { url: t.arg.string({ required: true }) },
    resolve: (_r, { url }) => getPanelAddressImpact(url),
  }),
}));

const PanelDnsRef = builder.objectRef<PanelDns>("PanelDns").implement({
  description: "What DNS says about the address the panel answers on.",
  fields: (t) => ({
    status: t.exposeString("status"),
    host: t.exposeString("host"),
    resolved: t.exposeStringList("resolved"),
    ipv6: t.exposeString("ipv6", {
      nullable: true,
      description:
        "This host's public IPv6, when its server agent reports one: what an AAAA record should point at.",
    }),
  }),
});

const PanelTunnelRef = builder.objectRef<PanelTunnel>("PanelTunnel").implement({
  description:
    "The Cloudflare Tunnel the panel can be served through: a connector on the panel's own server dials out to Cloudflare, so no connection has to reach that server from the internet. Deplo creates the tunnel, its routes and its DNS record with an API token it keeps encrypted and never returns.",
  fields: (t) => ({
    enabled: t.exposeBoolean("enabled"),
    hostname: t.exposeString("hostname", { nullable: true }),
    status: t.field({
      type: PanelTunnelStatusEnum,
      nullable: true,
      description:
        "What Cloudflare says, live: `healthy`, `degraded`, `down`, `inactive` (never connected), or `unknown` when it could not be asked. Null while the tunnel is off.",
      resolve: (x) => x.status,
    }),
    connections: t.exposeInt("connections", {
      description:
        "How many connections the connector holds open to Cloudflare.",
    }),
    error: t.exposeString("error", {
      nullable: true,
      description: "Why Cloudflare could not be asked how the tunnel is doing.",
    }),
    unavailable: t.exposeString("unavailable", {
      nullable: true,
      description:
        "Why a tunnel cannot be turned on here: the server running Deplo is not added, or its proxy is not one Deplo installed.",
    }),
    backupUrl: t.exposeString("backupUrl", {
      nullable: true,
      description:
        "Where turning the tunnel off moves the panel when no address is given: its backup address, or null while that is off.",
    }),
    warning: t.exposeString("warning", {
      nullable: true,
      description:
        "Something the change just made could not finish, such as deleting the old tunnel in Cloudflare.",
    }),
  }),
});

builder.mutationFields((t) => ({
  panelTunnel: t.field({
    type: PanelTunnelRef,
    authScopes: { instanceAdmin: true },
    description:
      "Read the panel's Cloudflare Tunnel, asking Cloudflare how it is doing. A mutation despite writing nothing, for the same reason panelHttps is one: it leaves the process.",
    resolve: () => getPanelTunnel(),
  }),
  setPanelTunnel: t.field({
    type: PanelTunnelRef,
    authScopes: { instanceAdmin: true },
    description:
      "Serve the panel at https://<hostname> through a Cloudflare Tunnel, or move the one it has to a new hostname. Deplo finds the hostname's zone, creates the tunnel with two routes (the panel, and the path its servers link in on), points the hostname at it, runs the connector beside the panel's proxy and moves the panel once the address answers; anything it did is undone if it does not. Refused when the hostname already has DNS records that do not point at this server. The token needs Account, Cloudflare Tunnel, Edit and Zone, DNS, Edit; omit it to reuse the saved one.",
    args: {
      hostname: t.arg.string({ required: true }),
      apiToken: t.arg.string({ required: false }),
    },
    resolve: (_r, { hostname, apiToken }) =>
      setPanelTunnel({ hostname, apiToken }),
  }),
  replacePanelTunnelToken: t.field({
    type: PanelTunnelRef,
    authScopes: { instanceAdmin: true },
    description:
      "Give the panel's Cloudflare Tunnel a new API token, for when Cloudflare refuses the saved one. Kept only once Cloudflare accepts it for the tunnel's account and zone; otherwise the saved token stays. The old token is not deleted in Cloudflare: that is for the admin to do.",
    args: { apiToken: t.arg.string({ required: true }) },
    resolve: (_r, { apiToken }) => replacePanelTunnelToken(apiToken),
  }),
  disablePanelTunnel: t.field({
    type: PanelTunnelRef,
    authScopes: { instanceAdmin: true },
    description:
      "Stop serving the panel through its Cloudflare Tunnel. The panel moves to `url`, or to its backup address when none is given, and the move is undone if that address does not answer. Deplo then deletes the tunnel and its DNS record in Cloudflare; what it could not delete comes back as `warning`.",
    args: { url: t.arg.string({ required: false }) },
    resolve: (_r, { url }) => disablePanelTunnel(url ?? null),
  }),
  setPanelUrl: t.field({
    type: InstanceSettingsRef,
    authScopes: { instanceAdmin: true },
    description:
      "Set the address this Deplo answers on, or pass no url to fall back to DEPLO_PUBLIC_URL. A bare domain becomes https://. The value is validated as a hostname with no path, no credentials and no shell metacharacters, because it is interpolated into copy-and-run strings such as a server's install command. On a Deplo that publishes itself through its own proxy this MOVES the panel's route too, and puts the old one back if the new address does not answer; DNS still has to point at the server first.",
    args: { url: t.arg.string({ required: false }) },
    resolve: (_r, { url }) => setPanelUrl(url ?? null),
  }),
  panelDns: t.field({
    type: PanelDnsRef,
    authScopes: { instanceAdmin: true },
    description:
      "Resolve the panel's own hostname and classify it the way a custom domain is classified: `valid` when its A or AAAA records point at this host and none points elsewhere, `cloudflare` when they are Cloudflare's anycast addresses and the origin cannot be read from DNS, `misconfigured` when it answers with something else, `pending` when it does not resolve, and `unknown` when there is nothing to check (a bare IP, or no host address on record). A mutation despite writing nothing, for the same reason panelHttps is one: it leaves the process.",
    resolve: () => checkPanelDns(),
  }),
  panelHttps: t.field({
    type: PanelHttpsRef,
    authScopes: { instanceAdmin: true },
    description:
      "Read how the panel is served off the proxy that publishes it, live. A mutation despite writing nothing, because it dials a server.",
    resolve: () => getPanelHttps(),
  }),
  setPanelHttps: t.field({
    type: PanelHttpsRef,
    authScopes: { instanceAdmin: true },
    description:
      "Serve the panel over https, or over plain http. Turning it off is for a panel whose address cannot get a certificate - it does not resolve publicly yet, :80 is closed, the box is internal - where https means a browser warning on a page nobody has logged into yet. Three things move together: the route goes to the :80 entrypoint (with that entrypoint's redirect pinned below it), the stored panel address takes the new scheme, and the session cookie drops its `__Secure-` prefix, without which the panel would load over http and be impossible to log into. The host's proxy is recreated to pick it up, so sites on that server - this panel included - are unreachable for the few seconds it takes to come back. On a Deplo installed before it published its own route, the first change ADOPTS that route: Deplo writes one beside the container labels the installer left and outranks them, after proving from inside the network that it knows where the panel listens.",
    args: { enabled: t.arg.boolean({ required: true }) },
    resolve: (_r, { enabled }) => setPanelHttps(enabled),
  }),
  setPanelFallback: t.field({
    type: InstanceSettingsRef,
    authScopes: { instanceAdmin: true },
    description:
      "Turn the generated `deplo-<hexip>.deplo.site` backup route on or off. Off drops the second router from the panel's own Traefik file and remembers the choice, so moving the address or the scheme afterwards does not put it back - which is the whole reason this is stored rather than read off the host. The panel then answers on its domain and nowhere else: if that domain, its DNS or its certificate breaks, the way back in is `deplo recover panel-address` on the server. Refused while the generated address IS the panel's own address, which would leave no route at all.",
    args: { enabled: t.arg.boolean({ required: true }) },
    resolve: (_r, { enabled }) => setPanelFallback(enabled),
  }),
  setDefaultLocale: t.field({
    type: InstanceSettingsRef,
    authScopes: { instanceAdmin: true },
    description:
      "Set the instance's default language: what the panel speaks to everyone who has not chosen one and whose browser asks for none it has, and what team notifications are written in. Only a published language is accepted. Recorded in Activity.",
    args: { locale: t.arg({ type: LocaleEnum, required: true }) },
    resolve: (_r, { locale }) => setDefaultLocale(locale),
  }),
  setGeneratedDomainZone: t.field({
    type: InstanceSettingsRef,
    authScopes: { instanceAdmin: true },
    description:
      "Name new generated App addresses in this domain instead of deplo.site: `<app>-<words>.<zone>`, each with its own Let's Encrypt certificate. Point a wildcard record (`*.<zone>`) at the server first. Null, an empty string or deplo.site goes back to the default. Addresses already given keep their name.",
    args: { zone: t.arg.string({ required: false }) },
    resolve: (_r, { zone }) => setGeneratedDomainZone(zone ?? null),
  }),
  setLogMaxDays: t.field({
    type: InstanceSettingsRef,
    authScopes: { instanceAdmin: true },
    description:
      "Set how far back the log viewer's time range may reach, in days. It is a ceiling on the ranges the picker offers, not a retention policy: docker rotates a container's logs by SIZE, so nothing here makes a host hold more of them, and a window that comes back empty says the host rotated them rather than pretending the app was quiet. Clamped rather than rejected - the field is a number input with the same bounds, so a value outside them arrived from an API client, and the honest answer to \"keep 900 days\" is the ceiling.",
    args: { days: t.arg.int({ required: true }) },
    resolve: (_r, { days }) => setLogMaxDays(days),
  }),
  setHistoryRetention: t.field({
    type: InstanceSettingsRef,
    authScopes: { instanceAdmin: true },
    description:
      "Set how much history the automatic cleanup keeps: deployments per App (10 to 1000) and days of Activity (30 to 3650). An omitted argument keeps its value; one outside the bounds is clamped. Recorded in Activity.",
    args: {
      deploymentsKept: t.arg.int(),
      activityKeepDays: t.arg.int(),
    },
    resolve: (_r, { deploymentsKept, activityKeepDays }) =>
      setHistoryRetention({ deploymentsKept, activityKeepDays }),
  }),
  setUsageReportsEnabled: t.field({
    type: InstanceSettingsRef,
    authScopes: { instanceAdmin: true },
    description:
      "Turn anonymous usage statistics on or off for the whole instance. Off takes effect at once - no final report, no goodbye - and clears the instance id, so turning it on again starts a history that cannot be joined to the old one. Recorded in Activity. Has no effect while the install set DO_NOT_TRACK=1.",
    args: { enabled: t.arg.boolean({ required: true }) },
    resolve: (_r, { enabled }) => setUsageReportsEnabled(enabled),
  }),
  welcomeSeen: t.field({
    type: "Boolean",
    authScopes: { loggedIn: true },
    description:
      "Mark the first-run welcome as shown, so it opens exactly once in an instance's life. Stamped on the singleton settings row rather than in the browser, because the wizard's `?welcome=1` is lost on a reload and a second browser would otherwise replay the celebration. Only the instance owner writes it; anybody else is a no-op, and so is a second call.",
    resolve: () => markWelcomeSeen(),
  }),
  dismissNetworkIsolationNotice: t.field({
    type: "Boolean",
    authScopes: { instanceAdmin: true },
    description:
      "Put the Overview's network-isolation notice away for good. It reports how many stacks the one-time move could not reach; the stacks themselves are untouched and each one still moves on its next deploy. `retryNetworkIsolation` brings the notice back if a stack still cannot be reached.",
    resolve: async () => {
      await dismissNetworkIsolationNotice();
      return true;
    },
  }),
  retryNetworkIsolation: t.field({
    type: "Boolean",
    authScopes: { instanceAdmin: true },
    description:
      "Run the network-isolation move again for every stack it could not reach the first time. Each app and database is brought up on the network its environment owns, one host at a time; one that still cannot be reached stays where it is and is reported in Activity. Safe to run more than once - a stack already on the right network is a no-op.",
    resolve: async () => {
      await retryNetworkIsolationSweep();
      return true;
    },
  }),
}));
