import { builder } from "../builder";
import {
  quotaCpuOvercommit,
  setQuotaCpuOvercommit,
  setTeamQuota,
  type TeamQuota,
} from "@/lib/data/quotas/quota";
import {
  setAppPriority,
  setDatabasePriority,
} from "@/lib/data/quotas/priority";
import {
  teamResources,
  type TeamResourcesDTO,
  type TeamUsageDTO,
  type WorkloadResourcesDTO,
} from "@/lib/data/quotas/resources";

const ResourcePriorityEnum = builder.enumType("ResourcePriority", {
  description:
    "How important an App or database is to its team. Stored and shown; nothing runs differently.",
  values: {
    low: { value: "low" },
    normal: { value: "normal" },
    high: { value: "high" },
  } as const,
});

const quotaFields = {
  cpuMillis: "CPU, in thousandths of a core.",
  memoryMb: "Memory, in MiB.",
  pids: "Processes running at once. Only on a Deplo with Origin.",
  diskGb: "Disk, in GiB.",
  bandwidthMbit: "Bandwidth each way, in Mbit/s. Only on a Deplo with Origin.",
  maxApps: "Apps.",
  maxDatabases: "Databases.",
  backupGb: "Backup space, in GiB. Only on a Deplo with Origin.",
  upgradeUrl:
    "Where the team goes for a bigger plan: an absolute https URL of at most 2048 characters. Only on a Deplo with Origin.",
} as const;

export const TeamQuotaRef = builder
  .objectRef<TeamQuota>("TeamQuota")
  .implement({
    description:
      "Beta: the most a team may use, on a Deplo with Origin its plan. A null field is no limit. Values only: nothing is stopped by them.",
    fields: (t) => {
      const int = (name: Exclude<keyof typeof quotaFields, "upgradeUrl">) =>
        t.exposeInt(name, { nullable: true, description: quotaFields[name] });
      return {
        cpuMillis: int("cpuMillis"),
        memoryMb: int("memoryMb"),
        pids: int("pids"),
        diskGb: int("diskGb"),
        bandwidthMbit: int("bandwidthMbit"),
        maxApps: int("maxApps"),
        maxDatabases: int("maxDatabases"),
        backupGb: int("backupGb"),
        upgradeUrl: t.exposeString("upgradeUrl", {
          nullable: true,
          description: quotaFields.upgradeUrl,
        }),
      };
    },
  });

const TeamQuotaInput = builder.inputType("TeamQuotaInput", {
  description:
    "The most a team may use, on a Deplo with Origin its plan. A field left out or null is no limit.",
  fields: (t) => {
    const int = (name: Exclude<keyof typeof quotaFields, "upgradeUrl">) =>
      t.int({ required: false, description: quotaFields[name] });
    return {
      cpuMillis: int("cpuMillis"),
      memoryMb: int("memoryMb"),
      pids: int("pids"),
      diskGb: int("diskGb"),
      bandwidthMbit: int("bandwidthMbit"),
      maxApps: int("maxApps"),
      maxDatabases: int("maxDatabases"),
      backupGb: int("backupGb"),
      upgradeUrl: t.string({
        required: false,
        description: quotaFields.upgradeUrl,
      }),
    };
  },
});

const WorkloadResourcesRef = builder
  .objectRef<WorkloadResourcesDTO>("WorkloadResources")
  .implement({
    description: "An App or database of the team, with its priority.",
    fields: (t) => ({
      id: t.exposeID("id", { nullable: false }),
      kind: t.exposeString("kind", { description: "app or database." }),
      name: t.exposeString("name"),
      slug: t.exposeString("slug"),
      priority: t.field({
        type: ResourcePriorityEnum,
        resolve: (w) => w.priority,
      }),
      memoryMaxMb: t.exposeInt("memoryMaxMb", {
        nullable: true,
        description: "Its own memory limit, from its resource settings.",
      }),
      memoryLowMb: t.exposeInt("memoryLowMb", {
        nullable: true,
        description: "Its own memory reservation, from its resource settings.",
      }),
      memoryBytes: t.exposeFloat("memoryBytes", { nullable: true }),
      cpuMillis: t.exposeInt("cpuMillis", { nullable: true }),
    }),
  });

const TeamUsageRef = builder
  .objectRef<TeamUsageDTO>("TeamResourceUsage")
  .implement({
    fields: (t) => ({
      cpuMillis: t.exposeInt("cpuMillis"),
      memoryBytes: t.exposeFloat("memoryBytes"),
      diskBytes: t.exposeFloat("diskBytes"),
      trafficInBytes: t.exposeFloat("trafficInBytes", {
        description: "Received this month (UTC).",
      }),
      trafficOutBytes: t.exposeFloat("trafficOutBytes", {
        description: "Sent this month (UTC).",
      }),
      sampledAt: t.exposeString("sampledAt"),
    }),
  });

const TeamResourcesRef = builder
  .objectRef<TeamResourcesDTO>("TeamResources")
  .implement({
    description: "Beta: the active team's limits and what it uses.",
    fields: (t) => ({
      quota: t.field({
        type: TeamQuotaRef,
        nullable: true,
        resolve: (r) => r.quota,
      }),
      usage: t.field({
        type: TeamUsageRef,
        nullable: true,
        description: "Null while nothing has measured the team.",
        resolve: (r) => r.usage,
      }),
      appCount: t.exposeInt("appCount"),
      databaseCount: t.exposeInt("databaseCount"),
      workloads: t.field({
        type: [WorkloadResourcesRef],
        resolve: (r) => r.workloads,
      }),
    }),
  });

builder.queryFields((t) => ({
  teamResources: t.field({
    type: TeamResourcesRef,
    authScopes: { loggedIn: true },
    description:
      "Beta: the active team's limits, what it uses and each App's priority.",
    resolve: () => teamResources(),
  }),
  quotaCpuOvercommit: t.float({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: how many times its cores a server may hand out as team CPU.",
    resolve: () => quotaCpuOvercommit(),
  }),
}));

builder.mutationFields((t) => ({
  setTeamQuota: t.field({
    type: TeamQuotaRef,
    nullable: true,
    authScopes: { instanceAdmin: true },
    description:
      "Beta: set a team's limits, on a Deplo with Origin its plan. Null removes them. Values only: nothing is stopped by them.",
    args: {
      teamId: t.arg.id({ required: true }),
      quota: t.arg({ type: TeamQuotaInput, required: false }),
    },
    resolve: (_r, { teamId, quota }) =>
      setTeamQuota(String(teamId), quota ?? null),
  }),
  setAppPriority: t.boolean({
    authScopes: { capability: "configure_apps" },
    description: "Beta: how important an App is to its team.",
    args: {
      id: t.arg.id({ required: true }),
      priority: t.arg({ type: ResourcePriorityEnum, required: true }),
    },
    resolve: async (_r, { id, priority }) => {
      await setAppPriority(String(id), priority);
      return true;
    },
  }),
  setDatabasePriority: t.boolean({
    authScopes: { capability: "configure_databases" },
    description: "Beta: how important a database is to its team.",
    args: {
      id: t.arg.id({ required: true }),
      priority: t.arg({ type: ResourcePriorityEnum, required: true }),
    },
    resolve: async (_r, { id, priority }) => {
      await setDatabasePriority(String(id), priority);
      return true;
    },
  }),
  setQuotaCpuOvercommit: t.float({
    authScopes: { instanceAdmin: true },
    description:
      "Beta: how many times its cores a server may hand out as team CPU. Only on a Deplo with Origin.",
    args: { ratio: t.arg.float({ required: true }) },
    resolve: (_r, { ratio }) => setQuotaCpuOvercommit(ratio),
  }),
}));
