import { builder } from "../../builder";
import { ServerRoleEnum } from "../enums";
import { TeamRef } from "../team";
import { serverRole } from "@/lib/data/servers/roster";
import { getServerTeams } from "@/lib/data/servers/team-access";
import { isBuildFallbackServer, isDeploHostServer } from "@/lib/deploy/domains";
import { serverAddressChoices } from "@/lib/data/servers/addresses";
import { serverAgentUpdate } from "@/lib/data/servers/agent-maintenance";
import type { AgentUpdateDTO } from "@/lib/data/servers/agent-update-state";
import { AGENT_VERSION, agentReach, reportedAgentVersion } from "@/lib/version";
import type { Server } from "@/lib/types/server";
import { serverSharesUserIds } from "@/lib/data/origin/userns";
import { localizeErrorText } from "@/lib/i18n/error-match";
import { currentLocale } from "@/lib/i18n/request-locale";

export const ServerStatusEnum = builder.enumType("ServerStatus", {
  values: ["online", "warning", "error", "offline", "provisioning"] as const,
});

export const AddressFamilyEnum = builder.enumType("AddressFamily", {
  values: ["ipv4", "ipv6"] as const,
});

const GeneratedAddressesRef = builder
  .objectRef<{
    ipv4: string | null;
    ipv6: string | null;
    inUse: string | null;
  }>("GeneratedAddresses")
  .implement({
    description:
      "The addresses this server's generated (.deplo.site) names can carry, read live from its server agent and DNS.",
    fields: (t) => ({
      ipv4: t.string({ nullable: true, resolve: (a) => a.ipv4 }),
      ipv6: t.string({ nullable: true, resolve: (a) => a.ipv6 }),
      inUse: t.string({
        nullable: true,
        description:
          "The address a name generated here right now embeds. Null when Deplo knows none.",
        resolve: (a) => a.inUse,
      }),
    }),
  });

const ServerTypeEnum = builder.enumType("ServerType", {
  values: ["remote"] as const,
});

export const AgentUpdateRef = builder
  .objectRef<AgentUpdateDTO>("ServerAgentUpdate")
  .implement({
    description:
      "Where Deplo's update of one server agent stands. Deplo retries a failed update on its own (1, 2, 4 … up to 60 minutes apart) for 24 hours from the first failure; `retryServerAgentUpdate` tries again now.",
    fields: (t) => ({
      running: t.exposeBoolean("running", {
        description:
          "An attempt is in progress; a retry is refused until it ends.",
      }),
      failed: t.exposeBoolean("failed", {
        description:
          "At least one attempt failed. Only then can an instance admin retry by hand.",
      }),
      gaveUp: t.exposeBoolean("gaveUp", {
        description:
          "24 hours passed since the first failure: no automatic retry is scheduled.",
      }),
      attempts: t.exposeInt("attempts"),
      failure: t.exposeString("failure", {
        description:
          'Why the last attempt failed: "busy" (a deploy was running), "unreachable", "error", or "no_return" (it took the new agent and did not come back, which pauses every other server). Empty before the first failure.',
      }),
      lastError: t.string({
        resolve: (r) => localizeErrorText(currentLocale(), r.lastError),
      }),
      firstFailedAt: t.exposeString("firstFailedAt", { nullable: true }),
      nextRetryAt: t.exposeString("nextRetryAt", { nullable: true }),
    }),
  });

export const ServerRef = builder.objectRef<Server>("Server").implement({
  description:
    "A connected host running deployments (reached via its server agent).",
  fields: (t) => ({
    id: t.exposeID("id", { nullable: false }),
    name: t.exposeString("name"),
    host: t.exposeString("host"),
    type: t.field({ type: ServerTypeEnum, resolve: (s) => s.type }),
    status: t.field({ type: ServerStatusEnum, resolve: (s) => s.status }),
    ip: t.exposeString("ip"),
    connectedFrom: t.string({
      nullable: true,
      description:
        "Where this server agent link last came from, as the panel's proxy saw it. Information only: a server is known by its server agent's key, never by an address, and two servers may share one (several machines behind one router).",
      resolve: (s) => s.connectedFrom ?? null,
    }),
    dockerVersion: t.exposeString("dockerVersion"),
    traefikEnabled: t.exposeBoolean("traefikEnabled"),
    cpuCores: t.exposeInt("cpuCores"),
    memoryMb: t.exposeInt("memoryMb"),
    diskGb: t.exposeInt("diskGb"),
    createdAt: t.exposeString("createdAt"),
    allTeams: t.exposeBoolean("allTeams", {
      description:
        "True (the default) when every team may target this server. False restricts it to `teams` (Settings → Servers → Team access).",
    }),
    deployConcurrency: t.exposeInt("deployConcurrency", {
      description:
        "How many deployments this server runs at once (default 1 = strict per-server serialization). Deploys on other servers run in parallel; a same-app deploy never overlaps regardless. Editable via setServerDeployConcurrency (instance-admin). With a build server, the lane belongs to the BUILDER - that is where a deploy's cost is.",
    }),
    role: t.field({
      type: ServerRoleEnum,
      description:
        "What this server is for: everything (the default), build (Docker but no proxy; it compiles for other hosts and runs nothing), storage (no Docker; it only holds backups) or import (a MIGRATION SOURCE: another platform's host, registered by the import wizard to read its volumes, out of every deploy and build picker and swept by nothing). Only the build axis is changeable after installation; import is refused by setServerRole in both directions.",
      resolve: (s) => serverRole(s),
    }),
    uninstallPending: t.exposeBoolean("uninstallPending", {
      description:
        "Deplo is still trying to take its server agent off this migration source, and will try again on its own. Nothing is asked of anyone while this is true. False for every other server.",
    }),
    uninstallError: t.string({
      description:
        "Why Deplo could not take its server agent off this migration source, after it stopped trying (three attempts over several minutes). Empty otherwise. This is the only state that needs a person: surface it verbatim next to the host-side uninstall command.",
      resolve: (r) => localizeErrorText(currentLocale(), r.uninstallError),
    }),
    hostArch: t.exposeString("hostArch", {
      description:
        'This host\'s CPU architecture ("amd64" | "arm64"), observed from the server agent. Empty when the server agent is too old to report it. A build server can only build for a host of the SAME architecture.',
    }),
    buildFallback: t.boolean({
      description:
        "Whether this host compiles for an app whose own build server could not be reached. On by default for the Deplo host and off for every other server, until setServerBuildFallback says otherwise. An app opts out of the whole chain with updateAppSettings' buildFallback.",
      resolve: (s) => isBuildFallbackServer(s),
    }),
    generatedAddressFamily: t.field({
      type: AddressFamilyEnum,
      nullable: true,
      description:
        "Which kind of address the generated (.deplo.site) domains of apps on this server carry: its IPv4 or IPv6, read automatically. Null is automatic: IPv4 when the host has one, IPv6 otherwise - and on the Deplo host, whichever the installer chose. preferredAddress, when set, wins. setServerAddressFamily changes it.",
      resolve: (s) => s.generatedAddressFamily,
    }),
    preferredAddress: t.string({
      nullable: true,
      description:
        "The IPv4 or IPv6 an admin typed for this server's generated (.deplo.site) domains; null reads it automatically (generatedAddressFamily). setServerPreferredAddress changes it.",
      resolve: (s) => s.preferredAddress,
    }),
    generatedAddresses: t.field({
      type: GeneratedAddressesRef,
      authScopes: { instanceAdmin: true },
      description:
        "Live: asks the server agent and DNS, so select it on one server at a time. Requires instanceAdmin.",
      resolve: (s) => serverAddressChoices(s),
    }),
    teams: t.field({
      type: [TeamRef],
      authScopes: { capability: "manage_team" },
      description:
        "Teams explicitly granted access when `allTeams` is false (empty otherwise - every team has access). Only an instance admin sees every team; anyone else sees the active team at most.",
      resolve: (s) => getServerTeams(s.id),
    }),
    provisioned: t.boolean({
      description:
        "True once the server agent has called home and been trusted.",
      resolve: (s) => Boolean(s.agent?.certFingerprint),
    }),
    agentVersion: t.string({
      nullable: true,
      description:
        "The server agent binary version last reported by this server on its last Hello. Null until the server agent has called home and been provisioned.",
      resolve: (s) => reportedAgentVersion(s),
    }),
    expectedAgentVersion: t.string({
      description:
        "The server agent version this server should be running: the one release of DeploCloud/deplo-agent this Deplo is pinned to. A newer agent is left alone, never downgraded.",
      resolve: () => AGENT_VERSION,
    }),
    sharesUserIds: t.boolean({
      nullable: true,
      authScopes: { instanceAdmin: true },
      description:
        "Beta: on a Deplo with Origin, true when this server's containers cannot keep their users apart (its server agent reports no separate user ids). Null without Origin, or until the server links. Requires instanceAdmin.",
      resolve: (s) => serverSharesUserIds(s.id),
    }),
    acceptSharedUserIds: t.boolean({
      nullable: true,
      authScopes: { instanceAdmin: true },
      description:
        "Beta: staff accepted, when adding it, that this server's containers share user ids. Requires instanceAdmin.",
      resolve: (s) => s.acceptSharedUserIds ?? false,
    }),
    agentUsable: t.boolean({
      description:
        "Whether this Deplo talks to the server agent at all. False when the server agent is older than the minimum this version of Deplo supports, which it updates on its own; when the server has not connected to Deplo yet, which it does by itself once it can; or when it can never connect (its server agent too old to, or left behind at an update stop on a version Deplo never read), which only reinstalling its server agent fixes. Everything on the server is refused meanwhile, though its apps keep running. True while it is not provisioned yet.",
      resolve: (s) => !s.agent?.certFingerprint || agentReach(s) === "usable",
    }),
    agentUpdate: t.field({
      type: AgentUpdateRef,
      nullable: true,
      authScopes: { instanceAdmin: true },
      description:
        "Deplo's update of this server agent, while one is in flight or has failed. Null otherwise. Requires instanceAdmin.",
      resolve: (s) => serverAgentUpdate(s.id),
    }),
    lastSeenAt: t.string({
      nullable: true,
      description: "Heartbeat cache (P5) - a hint, not the source of truth.",
      resolve: (s) => s.lastSeenAt ?? null,
    }),
    statusCheckedAt: t.string({
      nullable: true,
      description:
        "When `status` was last OBSERVED (ISO) - by a live agent Hello, or, for a server whose agent links in, by its link staying away - or null if it never has been. Read it WITH `status`: the pair is a timestamped observation, not a standing claim, and a client that shows the status without qualifying its age is showing a value that may be hours old. Never fabricated - a probe that times out or is throttled writes nothing.",
      resolve: (s) => s.statusCheckedAt ?? null,
    }),
    statusMessage: t.string({
      nullable: true,
      authScopes: { instanceAdmin: true },
      description:
        'Why `status` is not `online` - e.g. "The server agent is up but Docker is unreachable". Null when online or never probed. Requires instanceAdmin.',
      resolve: (s) =>
        s.statusMessage
          ? localizeErrorText(currentLocale(), s.statusMessage)
          : null,
    }),
    isDeploHost: t.boolean({
      description:
        "Whether this is the host running Deplo itself (the dashboard and API), as opposed to a remote that only runs the deploy agent: the server the installer enrolled for that machine, never one found by its address. It cannot be removed, and it is the only server that can restart the Deplo panel.",
      resolve: (s) => isDeploHostServer(s),
    }),
  }),
});
