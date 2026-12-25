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
import { assignAddress, releaseAddress } from "@/lib/data/ip-pool/assign";
import type { PoolKind } from "@/lib/data/ip-pool/binding";
import { setTeamSmtp, type TeamSmtpChange } from "@/lib/data/hosting/smtp";
import {
  auditServerHostReach,
  serverHostAudit,
  setNetworkLogDays,
  type HostAuditDTO,
  type NetworkLogDaysChange,
} from "@/lib/data/hosting/server-setup";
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
      "Experimental: an address of a server, as its server agent reports it or as staff added it.",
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
      "Experimental: who held a dedicated address and when, kept 24 months after release.",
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
    }),
  });

const TeamNetworkRef = builder
  .objectRef<TeamNetworkDTO>("TeamNetwork")
  .implement({
    description:
      "Experimental: the active team's own addresses, and whether its Apps may send mail on port 25.",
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
    "Experimental: what a customer's container on this server can reach of the server itself.",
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
      visitorIp: t.exposeString("visitorIp", { nullable: true }),
      method: t.exposeString("method", { nullable: true }),
      host: t.exposeString("host", { nullable: true }),
      path: t.exposeString("path", {
        nullable: true,
        description: "Without the query string.",
      }),
      status: t.exposeInt("status", { nullable: true }),
      bytes: t.exposeFloat("bytes", { nullable: true }),
      durationMs: t.exposeFloat("durationMs", { nullable: true }),
    }),
  });

const NetworkLogMatchRef = builder
  .objectRef<NetworkLogMatch>("NetworkLogMatch")
  .implement({
    fields: (t) => ({
      teamId: t.exposeID("teamId", {
        nullable: true,
        description: "Null: no team is known for these rows.",
      }),
      teamName: t.exposeString("teamName", { nullable: true }),
      appId: t.exposeID("appId", { nullable: true }),
      name: t.exposeString("name", {
        nullable: true,
        description: "The App's or the database's name.",
      }),
      since: t.exposeString("since", {
        nullable: true,
        description:
          "Since when the team held the address; null when it was not the team's own.",
      }),
      rows: t.field({ type: [NetworkLogRowRef], resolve: (m) => m.rows }),
    }),
  });

const NotReadReasonEnum = builder.enumType("NetworkLogNotReadReason", {
  description:
    "offline: it did not answer. outdated: its server agent does not keep this log. removed: it is not in this instance anymore.",
  values: ["offline", "outdated", "removed"] as const,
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
        resolve: (r) => r.matches,
      }),
      searched: t.exposeInt("searched", {
        description: "How many servers held the address in the window.",
      }),
      unreachable: t.field({
        type: [NetworkLogUnreachableRef],
        resolve: (r) => r.unreachable,
      }),
      incomplete: t.field({
        type: [NetworkLogServerRef],
        description: "Their logs do not go back to the start of the window.",
        resolve: (r) => r.incomplete,
      }),
      truncated: t.exposeBoolean("truncated", {
        description:
          "There is more than the first 1000 rows, or more log than one search reads.",
      }),
    }),
  });

builder.queryFields((t) => ({
  searchNetworkLogs: t.field({
    type: NetworkLogResultRef,
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: on a hosting Deplo, which team and App used an address of its servers around a time, asked to the servers now. A host or a visitor reads the visits; without them, or with a port, the outgoing connections. Recorded in Activity.",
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
      host: t.arg.string({ description: "The domain visited." }),
      visitor: t.arg.string({ description: "The visitor's address." }),
    },
    resolve: (_r, args) => searchNetworkLogs(args),
  }),
  serverAddressPool: t.field({
    type: [PoolAddressRef],
    authScopes: { instanceAdmin: true },
    description: "Experimental: a server's addresses and who holds each.",
    args: { serverId: t.arg.id({ required: true }) },
    resolve: (_r, { serverId }) => serverAddressPool(String(serverId)),
  }),
  ipAssignmentHistory: t.field({
    type: [IpAssignmentRef],
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: the last 200 assignments of a server or an address, newest first.",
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
    authScopes: { loggedIn: true },
    resolve: () => teamNetwork(),
  }),
  serverHostAudit: t.field({
    type: HostAuditRef,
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
      "Experimental: open or close port 25 (outgoing mail) for a team's Apps on every server it uses. Refused on a standard Deplo, which does not block it.",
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
      "Experimental: check now what a customer's container on this server can reach of the server itself.",
    args: { serverId: t.arg.id({ required: true }) },
    resolve: (_r, { serverId }) => auditServerHostReach(String(serverId)),
  }),
  setNetworkLogDays: t.field({
    type: NetworkLogDaysRef,
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: how many whole days, at least 1, each server of a hosting Deplo keeps its connections log and its visits log. An omitted argument keeps its value. Recorded in Activity.",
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
      "Experimental: put a server's address in the pool as a kind, or take it out (kind null).",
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
      "Experimental: give a dedicated address to a team, or to one of its Apps. Its Apps leave from it at once and publish ports on it at their next deploy.",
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
  releaseAddress: t.boolean({
    authScopes: { instanceAdmin: true },
    description:
      "Experimental: take a dedicated address back. The history keeps it 24 months.",
    args: { id: t.arg.id({ required: true }) },
    resolve: async (_r, { id }) => {
      await releaseAddress(String(id));
      return true;
    },
  }),
}));
