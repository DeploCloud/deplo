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

// https://deplo.build/docs/hosting/ip-addresses
const PoolKindEnum = builder.enumType("IpPoolKind", {
  description:
    "shared: Apps without their own address use it. dedicated: staff give it to one team or App. egress: networks without their own address leave from it.",
  values: ["shared", "dedicated", "egress"] as const,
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
    description: "Experimental: the active team's own addresses.",
    fields: (t) => ({
      addresses: t.field({
        type: [TeamNetworkAddressRef],
        resolve: (n) => n.addresses,
      }),
    }),
  });

builder.queryFields((t) => ({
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
}));

builder.mutationFields((t) => ({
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
