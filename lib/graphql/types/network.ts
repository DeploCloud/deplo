import { builder } from "../builder";
import {
  ipAssignmentHistory,
  serverAddressPool,
  setPoolAddress,
  teamNetwork,
  type IpAssignmentDTO,
  type PoolAddressDTO,
  type TeamNetworkDTO,
} from "@/lib/data/ip-pool/pool";
import { assignAddress } from "@/lib/data/ip-pool/assign";
import { releaseAddress } from "@/lib/data/ip-pool/release";
import {
  leaveAddress,
  takeAddress,
  teamSubnets,
  type TeamSubnetDTO,
} from "@/lib/data/ip-pool/subnets";
import type { PoolKind } from "@/lib/data/ip-pool/binding";
import { setTeamSmtp, type TeamSmtpChange } from "@/lib/data/origin/smtp";
import {
  auditServerHostReach,
  serverHostAudit,
  setNetworkLogDays,
  type HostAuditDTO,
  type NetworkLogDaysChange,
} from "@/lib/data/origin/server-setup";
import {
  searchNetworkLogs,
  type NetworkLogMatch,
  type NetworkLogResult,
  type NetworkLogRow,
} from "@/lib/data/network-logs/search";

const PoolKindEnum = builder.enumType("IpPoolKind", {
  description:
    "shared: Apps without their own address use it. dedicated: staff give it to one team or App.",
  values: ["shared", "dedicated"] as const,
});

const PoolHolderRef = builder
  .objectRef<NonNullable<PoolAddressDTO["holder"]>>("IpPoolHolder")
  .implement({
    fields: (t) => ({
      assignmentId: t.exposeID("assignmentId", { nullable: false }),
      teamId: t.exposeID("teamId", { nullable: false }),
      teamName: t.exposeString("teamName"),
      appId: t.exposeID("appId", { nullable: true }),
      appName: t.exposeString("appName", { nullable: true }),
      assignedAt: t.exposeString("assignedAt"),
    }),
  });

const PoolAddressRef = builder
  .objectRef<PoolAddressDTO>("IpPoolAddress")
  .implement({
    description:
      "Beta: an address of a server, as its server agent reports it or as staff added it.",
    fields: (t) => ({
      address: t.exposeString("address"),
      family: t.exposeString("family", { description: "ipv4 or ipv6." }),
      kind: t.field({
        type: PoolKindEnum,
        nullable: true,
        description: "Null: not in the pool.",
        resolve: (a) => a.kind,
      }),
      onServer: t.exposeBoolean("onServer", {
        description: "The server agent sees it on the server right now.",
      }),
      usual: t.exposeBoolean("usual", {
        description:
          "The server goes out from it, and so does every team with no address of its own there.",
      }),
      subnet: t.exposeString("subnet", {
        nullable: true,
        description:
          "The subnet it is in. A dedicated subnet also lists its first free addresses.",
      }),
      holder: t.field({
        type: PoolHolderRef,
        nullable: true,
        resolve: (a) => a.holder,
      }),
    }),
  });

const IpAssignmentRef = builder
  .objectRef<IpAssignmentDTO>("IpAssignment")
  .implement({
    description:
      "Beta: who held a dedicated address and when, kept 24 months after release.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      serverId: t.exposeID("serverId", { nullable: false }),
      address: t.exposeString("address"),
      teamId: t.exposeID("teamId", { nullable: false }),
      teamName: t.exposeString("teamName"),
      appId: t.exposeID("appId", { nullable: true }),
      appName: t.exposeString("appName", { nullable: true }),
      billingClientRef: t.exposeString("billingClientRef", { nullable: true }),
      assignedBy: t.exposeString("assignedBy"),
      assignedAt: t.exposeString("assignedAt"),
      releasedBy: t.exposeString("releasedBy", { nullable: true }),
      releasedAt: t.exposeString("releasedAt", { nullable: true }),
    }),
  });

const TeamNetworkAddressRef = builder
  .objectRef<TeamNetworkDTO["addresses"][number]>("TeamNetworkAddress")
  .implement({
    fields: (t) => ({
      address: t.exposeString("address"),
      serverName: t.exposeString("serverName"),
      appName: t.exposeString("appName", {
        nullable: true,
        description: "Set when the address is one App's alone.",
      }),
      assignmentId: t.exposeID("assignmentId", {
        nullable: true,
        description:
          "What `leaveAddress` takes: set when it is of a subnet of the team's own.",
      }),
    }),
  });

const TeamSubnetAppRef = builder
  .objectRef<TeamSubnetDTO["apps"][number]>("TeamSubnetApp")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      name: t.exposeString("name"),
    }),
  });

const TeamSubnetRef = builder.objectRef<TeamSubnetDTO>("TeamSubnet").implement({
  description:
    "Beta: a subnet that is the active team's own. It chooses which App gets which address.",
  fields: (t) => ({
    cidr: t.exposeString("cidr"),
    serverId: t.exposeID("serverId", { nullable: false }),
    serverName: t.exposeString("serverName"),
    size: t.exposeInt("size", {
      nullable: true,
      description: "Addresses it can use; null when there are too many to say.",
    }),
    held: t.exposeInt("held", { description: "Addresses in use." }),
    nextFree: t.exposeString("nextFree", { nullable: true }),
    apps: t.field({
      type: [TeamSubnetAppRef],
      description: "The team's Apps on that server.",
      resolve: (s) => s.apps,
    }),
  }),
});

const TeamNetworkRef = builder
  .objectRef<TeamNetworkDTO>("TeamNetwork")
  .implement({
    description:
      "Beta: the active team's own addresses, and whether its Apps may send mail on port 25.",
    fields: (t) => ({
      addresses: t.field({
        type: [TeamNetworkAddressRef],
        resolve: (n) => n.addresses,
      }),
      smtpOpen: t.exposeBoolean("smtpOpen"),
    }),
  });

const TeamSmtpChangeRef = builder
  .objectRef<TeamSmtpChange>("TeamSmtpChange")
  .implement({
    fields: (t) => ({
      open: t.exposeBoolean("open"),
      notApplied: t.exposeStringList("notApplied", {
        description:
          "Names of the servers that did not take it yet; each takes it when it next connects, or at the team's next deploy there.",
      }),
    }),
  });

const ReachProbeRef = builder
  .objectRef<HostAuditDTO["probes"][number]>("HostReachProbe")
  .implement({
    fields: (t) => ({
      target: t.exposeString("target"),
      address: t.exposeString("address"),
      port: t.exposeInt("port"),
      reachable: t.exposeBoolean("reachable"),
      expected: t.exposeBoolean("expected", {
        description: "Whether a customer's container is meant to reach it.",
      }),
    }),
  });

const HostAuditRef = builder.objectRef<HostAuditDTO>("HostAudit").implement({
  description:
    "Beta: what a customer's container on this server can reach of the server itself.",
  fields: (t) => ({
    checkedAt: t.exposeString("checkedAt", { nullable: true }),
    findings: t.exposeInt("findings", {
      description: "Probes that answered and should not have.",
    }),
    probes: t.field({ type: [ReachProbeRef], resolve: (a) => a.probes }),
  }),
});

const NetworkLogDaysRef = builder
  .objectRef<NetworkLogDaysChange>("NetworkLogDaysChange")
  .implement({
    fields: (t) => ({
      connections: t.exposeInt("connections"),
      access: t.exposeInt("access"),
      notApplied: t.exposeStringList("notApplied", {
        description:
          "Names of the servers that did not take it yet; each takes it when it next connects.",
      }),
    }),
  });

const NetworkLogRowRef = builder
  .objectRef<NetworkLogRow>("NetworkLogRow")
  .implement({
    description:
      "A connection an App opened, or a visit to one: the fields of the other kind are null.",
    fields: (t) => ({
      at: t.exposeString("at"),
      serverName: t.exposeString("serverName"),
      protocol: t.exposeString("protocol", { nullable: true }),
      sourceIp: t.exposeString("sourceIp", { nullable: true }),
      sourcePort: t.exposeInt("sourcePort", { nullable: true }),
      egressIp: t.exposeString("egressIp", {
        nullable: true,
        description: "The address the connection left the server from.",
      }),
      destinationIp: t.exposeString("destinationIp", { nullable: true }),
      destinationPort: t.exposeInt("destinationPort", { nullable: true }),
      container: t.exposeString("container", {
        nullable: true,
        description: "Empty: it was gone before its name could be read.",
      }),
      network: t.exposeString("network", { nullable: true }),
      visitorIp: t.exposeString("visitorIp", { nullable: true }),
      method: t.exposeString("method", { nullable: true }),
      host: t.exposeString("host", { nullable: true }),
      path: t.exposeString("path", {
        nullable: true,
        description:
          "Without the query string; on the panel's own addresses a token reads as `…`.",
      }),
      status: t.exposeInt("status", { nullable: true }),
      bytes: t.exposeFloat("bytes", { nullable: true }),
      durationMs: t.exposeFloat("durationMs", { nullable: true }),
      router: t.exposeString("router", {
        nullable: true,
        description: "The proxy's route that answered.",
      }),
    }),
  });

const NetworkLogAddressEnum = builder.enumType("NetworkLogAddress", {
  description:
    "own: it was this team's alone. shared: nobody's alone. other: it was given to another team or App. none: no team is on record as having it.",
  values: ["own", "shared", "other", "none"] as const,
});

const NetworkLogMatchRef = builder
  .objectRef<NetworkLogMatch>("NetworkLogMatch")
  .implement({
    fields: (t) => ({
      teamId: t.exposeID("teamId", {
        nullable: true,
        description:
          "The team at the time of the rows. Null: none is known for them.",
      }),
      teamName: t.exposeString("teamName", { nullable: true }),
      teamSlug: t.exposeString("teamSlug", {
        nullable: true,
        description: "Null: the team was deleted.",
      }),
      nowTeamId: t.exposeID("nowTeamId", {
        nullable: true,
        description:
          "The team the App or the database belongs to today, when it is another one. With `ownerToday`, the team of the domain visited, which may be the right one.",
      }),
      nowTeamName: t.exposeString("nowTeamName", { nullable: true }),
      appId: t.exposeID("appId", {
        nullable: true,
        description: "Also of an App deleted since.",
      }),
      name: t.exposeString("name", {
        nullable: true,
        description:
          "The App's or the database's name. Null: it was not recognised.",
      }),
      ownerToday: t.exposeBoolean("ownerToday", {
        description:
          "Nothing proves the team: it is only the owner today, or who had the address then when `address` is `own`.",
      }),
      address: t.field({
        type: NetworkLogAddressEnum,
        nullable: true,
        description:
          "Whose the address was at that time. Null for visits, whose log does not say which address they reached.",
        resolve: (m) => m.address,
      }),
      since: t.exposeString("since", {
        nullable: true,
        description:
          "Since when the address was the team's own; null when it was not.",
      }),
      until: t.exposeString("until", {
        nullable: true,
        description: "Until when; null while it still is.",
      }),
      rows: t.field({ type: [NetworkLogRowRef], resolve: (m) => m.rows }),
    }),
  });

const NotReadReasonEnum = builder.enumType("NetworkLogNotReadReason", {
  description:
    "offline: it did not answer. stopped: it stopped answering midway, so its rows are only some. outdated: its server agent does not keep this log. removed: it is not in this instance anymore.",
  values: ["offline", "stopped", "outdated", "removed"] as const,
});

const NetworkLogServerRef = builder
  .objectRef<NetworkLogResult["incomplete"][number]>("NetworkLogServer")
  .implement({
    fields: (t) => ({
      serverId: t.exposeID("serverId", { nullable: false }),
      serverName: t.exposeString("serverName"),
    }),
  });

const NetworkLogUnreachableRef = builder
  .objectRef<NetworkLogResult["unreachable"][number]>("NetworkLogUnreachable")
  .implement({
    fields: (t) => ({
      serverId: t.exposeID("serverId", { nullable: false }),
      serverName: t.exposeString("serverName"),
      reason: t.field({ type: NotReadReasonEnum, resolve: (s) => s.reason }),
    }),
  });

const NetworkLogResultRef = builder
  .objectRef<NetworkLogResult>("NetworkLogResult")
  .implement({
    fields: (t) => ({
      matches: t.field({
        type: [NetworkLogMatchRef],
        description: "Who had the address at the time asked comes first.",
        resolve: (r) => r.matches,
      }),
      searched: t.exposeInt("searched", {
        description:
          "How many servers had the address in the window, or have it today.",
      }),
      unreachable: t.field({
        type: [NetworkLogUnreachableRef],
        description:
          "Servers whose logs could not be read. With none searched: those that could not say whether they have the address.",
        resolve: (r) => r.unreachable,
      }),
      incomplete: t.field({
        type: [NetworkLogServerRef],
        description: "Their logs do not cover the whole window.",
        resolve: (r) => r.incomplete,
      }),
      lost: t.field({
        type: [NetworkLogServerRef],
        description:
          "Their server agent could not keep every row of the days searched, maybe not in this window.",
        resolve: (r) => r.lost,
      }),
      trimmed: t.field({
        type: [NetworkLogServerRef],
        description:
          "Their log reached its ceiling and dropped days the settings still keep.",
        resolve: (r) => r.trimmed,
      }),
      unseen: t.field({
        type: [NetworkLogServerRef],
        description:
          "They do not have the address on themselves, so their log cannot be searched by it.",
        resolve: (r) => r.unseen,
      }),
      addedLater: t.field({
        type: [NetworkLogServerRef],
        description:
          "The address joined their pool after the window: it may have been elsewhere then.",
        resolve: (r) => r.addedLater,
      }),
      unread: t.field({
        type: [NetworkLogServerRef],
        description:
          "The search's time ended before any of their log was read.",
        resolve: (r) => r.unread,
      }),
      truncated: t.exposeBoolean("truncated", {
        description:
          "There is more than the 1000 rows nearest to the time asked, or than one search reads in a minute.",
      }),
    }),
  });

builder.queryFields((t) => ({
  searchNetworkLogs: t.field({
    type: NetworkLogResultRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: on a Deplo with Origin, which team and App used an address of its servers around a time, asked to the servers now. A host or a visitor reads the visits; without them, or with a port or a destination, the outgoing connections. Recorded in Activity.",
    args: {
      ip: t.arg.string({
        required: true,
        description: "An address of one of the servers, not a visitor's.",
      }),
      at: t.arg.string({ required: true, description: "ISO 8601." }),
      windowMinutes: t.arg.int({
        required: true,
        description: "Minutes before and after `at`, 1 to 1440.",
      }),
      port: t.arg.int({ description: "The port connected to." }),
      destination: t.arg.string({ description: "The address connected to." }),
      host: t.arg.string({ description: "The domain visited." }),
      visitor: t.arg.string({ description: "The visitor's address." }),
    },
    resolve: (_r, args) => searchNetworkLogs(args),
  }),
  serverAddressPool: t.field({
    type: [PoolAddressRef],
    authScopes: { instanceAdmin: true },
    description: "Beta: a server's addresses and who holds each.",
    args: { serverId: t.arg.id({ required: true }) },
    resolve: (_r, { serverId }) => serverAddressPool(String(serverId)),
  }),
  ipAssignmentHistory: t.field({
    type: [IpAssignmentRef],
    authScopes: { instanceAdmin: true },
    description:
      "Beta: the last 200 assignments of a server or an address, newest first.",
    args: {
      serverId: t.arg.id({ required: false }),
      address: t.arg.string({ required: false }),
    },
    resolve: (_r, { serverId, address }) =>
      ipAssignmentHistory({
        serverId: serverId ? String(serverId) : null,
        address,
      }),
  }),
  teamNetwork: t.field({
    type: TeamNetworkRef,
    description:
      "Beta: the active team's own addresses, and whether its apps may send mail.",
    authScopes: { loggedIn: true },
    resolve: () => teamNetwork(),
  }),
  teamSubnets: t.field({
    type: [TeamSubnetRef],
    description:
      "Beta: the address ranges the active team holds, one server at a time.",
    authScopes: { loggedIn: true },
    resolve: () => teamSubnets(),
  }),
  serverHostAudit: t.field({
    type: HostAuditRef,
    description:
      "Beta: the last check of what a customer's container on this server can reach of the server itself.",
    authScopes: { instanceAdmin: true },
    args: { serverId: t.arg.id({ required: true }) },
    resolve: (_r, { serverId }) => serverHostAudit(String(serverId)),
  }),
}));

builder.mutationFields((t) => ({
  setTeamSmtp: t.field({
    type: TeamSmtpChangeRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: open or close port 25 (outgoing mail) for a team's Apps on every server it uses. Refused on a standard Deplo, which does not block it.",
    args: {
      teamId: t.arg.id({ required: true }),
      open: t.arg.boolean({ required: true }),
    },
    resolve: (_r, { teamId, open }) => setTeamSmtp(String(teamId), open),
  }),
  auditServerHostReach: t.field({
    type: HostAuditRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: check now what a customer's container on this server can reach of the server itself. Refused on a standard Deplo.",
    args: { serverId: t.arg.id({ required: true }) },
    resolve: (_r, { serverId }) => auditServerHostReach(String(serverId)),
  }),
  setNetworkLogDays: t.field({
    type: NetworkLogDaysRef,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: how many whole days, at least 1, each server of a Deplo with Origin keeps its connections log and its visits log. An omitted argument keeps its value. Recorded in Activity. Refused on a standard Deplo.",
    args: { connections: t.arg.int(), access: t.arg.int() },
    resolve: (_r, { connections, access }) =>
      setNetworkLogDays({
        connections: connections ?? undefined,
        access: access ?? undefined,
      }),
  }),
  setPoolAddress: t.boolean({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: put a server's address in the pool as a kind, or take it out (kind null). A standard Deplo only takes out.",
    args: {
      serverId: t.arg.id({ required: true }),
      address: t.arg.string({ required: true }),
      kind: t.arg({ type: PoolKindEnum, required: false }),
    },
    resolve: async (_r, { serverId, address, kind }) => {
      await setPoolAddress(
        String(serverId),
        address,
        (kind ?? null) as PoolKind | null,
      );
      return true;
    },
  }),
  assignAddress: t.id({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: give a dedicated address to a team, or to one of its Apps. Its Apps leave from it at once and publish ports on it at their next deploy. Refused on a standard Deplo.",
    args: {
      serverId: t.arg.id({ required: true }),
      address: t.arg.string({ required: true }),
      teamId: t.arg.id({ required: true }),
      appId: t.arg.id({ required: false }),
    },
    resolve: (_r, a) =>
      assignAddress({
        serverId: String(a.serverId),
        address: a.address,
        teamId: String(a.teamId),
        appId: a.appId ? String(a.appId) : null,
      }),
  }),
  takeAddress: t.id({
    authScopes: { loggedIn: true },
    description:
      "Beta: use an address of a subnet that is the active team's own, for one App or for the whole team (no appId). Refused on a standard Deplo.",
    args: {
      serverId: t.arg.id({ required: true }),
      address: t.arg.string({ required: true }),
      appId: t.arg.id({ required: false }),
    },
    resolve: (_r, a) =>
      takeAddress({
        serverId: String(a.serverId),
        address: a.address,
        appId: a.appId ? String(a.appId) : null,
      }),
  }),
  leaveAddress: t.boolean({
    authScopes: { loggedIn: true },
    description:
      "Beta: stop using an address of a subnet that is the active team's own. Ports on it close, or move to another address of the App.",
    args: { assignmentId: t.arg.id({ required: true }) },
    resolve: async (_r, { assignmentId }) => {
      await leaveAddress(String(assignmentId));
      return true;
    },
  }),
  releaseAddress: t.boolean({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: take a dedicated address back. The history keeps it 24 months.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await releaseAddress(String(id));
      return true;
    },
  }),
}));
