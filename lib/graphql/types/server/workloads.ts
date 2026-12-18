import { builder } from "../../builder";
import { WorkloadKindEnum } from "../enums";
import {
  listServerWorkloads,
  type ServerWorkload,
  type WorkloadContainer,
} from "@/lib/data/servers/workloads";
import {
  getServerDiskUsage,
  type DiskWorkload,
  type ServerDiskUsage,
} from "@/lib/data/servers/disk-usage";

const WorkloadContainerRef = builder
  .objectRef<WorkloadContainer>("WorkloadContainer")
  .implement({
    description: "One container of an app or database, from the live stream.",
    fields: (t) => ({
      name: t.exposeString("name"),
      state: t.exposeString("state", {
        description: 'Docker\'s state: "running", "restarting", "exited", ...',
      }),
      health: t.exposeString("health", {
        description:
          '"healthy", "unhealthy" or "starting"; empty when the image has no healthcheck.',
      }),
      cpu: t.exposeFloat("cpu", { description: "Percent, like docker stats." }),
      memUsed: t.exposeFloat("memUsed", { description: "Bytes." }),
      restartCount: t.exposeInt("restartCount"),
    }),
  });

const ServerWorkloadRef = builder
  .objectRef<ServerWorkload>("ServerWorkload")
  .implement({
    description:
      "An app or database placed on a server, with its live status and usage.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      kind: t.field({ type: WorkloadKindEnum, resolve: (x) => x.kind }),
      name: t.exposeString("name"),
      logo: t.exposeString("logo", { nullable: true }),
      logoTone: t.exposeString("logoTone", { nullable: true }),
      engine: t.exposeString("engine", {
        nullable: true,
        description: 'A database\'s engine ("postgres"); null for an app.',
      }),
      teamName: t.exposeString("teamName"),
      teamSlug: t.exposeString("teamSlug"),
      teamAvatarUrl: t.exposeString("teamAvatarUrl", { nullable: true }),
      href: t.exposeString("href", {
        nullable: true,
        description:
          "Its page, or null when the viewer is not in the owning team.",
      }),
      project: t.exposeString("project", { nullable: true }),
      environment: t.exposeString("environment", { nullable: true }),
      status: t.exposeString("status", {
        description:
          "The live status shown on its badge: active, restarting, unhealthy, down, idle, error, ...",
      }),
      cpu: t.exposeFloat("cpu", { nullable: true }),
      memUsed: t.exposeFloat("memUsed", { nullable: true }),
      netRx: t.exposeFloat("netRx", {
        nullable: true,
        description: "Bytes per second received, over its last two samples.",
      }),
      netTx: t.exposeFloat("netTx", {
        nullable: true,
        description: "Bytes per second sent, over its last two samples.",
      }),
      restarts: t.exposeInt("restarts"),
      containers: t.field({
        type: [WorkloadContainerRef],
        resolve: (w) => w.containers,
      }),
    }),
  });

builder.queryFields((t) => ({
  serverWorkloads: t.field({
    type: [ServerWorkloadRef],
    authScopes: { instanceAdmin: true },
    description:
      "Every team's apps and databases on one server, with live status and usage. Instance admins only.",
    args: { id: t.arg.id({ required: true }) },
    resolve: (_r, { id }) => listServerWorkloads(id),
  }),
}));

const DiskWorkloadRef = builder
  .objectRef<DiskWorkload>("DiskWorkload")
  .implement({
    description: "An app or database and the bytes its data keeps on disk.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      kind: t.field({ type: WorkloadKindEnum, resolve: (x) => x.kind }),
      name: t.exposeString("name"),
      logo: t.exposeString("logo", { nullable: true }),
      logoTone: t.exposeString("logoTone", { nullable: true }),
      engine: t.exposeString("engine", { nullable: true }),
      href: t.exposeString("href", { nullable: true }),
      bytes: t.exposeFloat("bytes"),
    }),
  });

const ServerDiskUsageRef = builder
  .objectRef<ServerDiskUsage>("ServerDiskUsage")
  .implement({
    description:
      "What takes a server's disk, measured at most every few minutes.",
    fields: (t) => ({
      workloads: t.field({
        type: [DiskWorkloadRef],
        description: "Apps and databases keeping data, biggest first.",
        resolve: (u) => u.workloads,
      }),
      cleanableBytes: t.exposeFloat("cleanableBytes", {
        nullable: true,
        description: "What a cleanup would free now; null when unknown.",
      }),
      measuredAt: t.exposeString("measuredAt"),
      refreshing: t.exposeBoolean("refreshing", {
        description:
          "A newer measurement is running; this one stays until it lands.",
      }),
    }),
  });

builder.queryFields((t) => ({
  serverDiskUsage: t.field({
    type: ServerDiskUsageRef,
    nullable: true,
    authScopes: { instanceAdmin: true },
    description:
      "What takes one server's disk: every team's apps and databases, and what a cleanup would free. Instance admins only; null when its server agent cannot measure.",
    args: { serverId: t.arg.id({ required: true }) },
    resolve: (_r, { serverId }) => getServerDiskUsage(serverId),
  }),
}));
