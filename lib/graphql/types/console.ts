import { builder } from "../builder";
import {
  getConsoleInfo,
  getLogsInfo,
  getShellLabel,
  getAppRuntime,
  getOverviewAppStates,
  execInContainer,
  type ConsoleInfo,
  type LogsInfo,
  type ConsoleInstance,
  type AppRuntime,
  type RuntimeContainer,
  type OverviewAppState,
  type OverviewRuntime,
} from "@/lib/data/console";
import { AppStatusEnum } from "./enums";
import type { OverviewDatabaseState } from "@/lib/data/console/overview-app-states";
import {
  getDatabaseRuntime,
  getOverviewDatabaseStates,
  getDatabaseConsoleInfo,
  getDatabaseLogsInfo,
  getDatabaseShellLabel,
  execInDatabase,
} from "@/lib/data/databases/console";
import {
  appLogsSnapshot,
  databaseLogsSnapshot,
  type LogsSnapshot,
} from "@/lib/data/logs-snapshot";

const ConsoleInstanceRef = builder
  .objectRef<ConsoleInstance>("ConsoleInstance")
  .implement({
    description: "A single attachable container in an app's stack.",
    fields: (t) => ({
      name: t.exposeString("name"),
      service: t.exposeString("service"),
      image: t.exposeString("image"),
      running: t.exposeBoolean("running"),
      exposed: t.exposeBoolean("exposed"),
      user: t.exposeString("user"),
      workdir: t.exposeString("workdir"),
      openStdin: t.exposeBoolean("openStdin"),
      tty: t.exposeBoolean("tty"),
      replica: t.exposeString("replica", {
        nullable: true,
        description:
          "`web-2` when this is one of several replicas of its service; null " +
          "for a lone container. Read from the container name, never stored.",
      }),
    }),
  });

const ConsoleInfoRef = builder.objectRef<ConsoleInfo>("ConsoleInfo").implement({
  description:
    "Console attach info for an app (no shell probe - fetch the shell " +
    "label separately via shellLabel).",
  fields: (t) => ({
    containerName: t.exposeString("containerName"),
    image: t.exposeString("image"),
    running: t.exposeBoolean("running"),
    instances: t.field({
      type: [ConsoleInstanceRef],
      resolve: (c) => c.instances,
    }),
  }),
});

const LogsInfoRef = builder.objectRef<LogsInfo>("LogsInfo").implement({
  description: "Lighter container list for the logs viewer (no shell probe).",
  fields: (t) => ({
    running: t.exposeBoolean("running"),
    streamable: t.exposeBoolean("streamable", {
      description:
        "A real container exists on the host, so its logs can be streamed - " +
        "whether it is running, restarting or exited. Attach on this, not on " +
        "`running`: a crash-looping container is the one whose logs you need.",
    }),
    unreachable: t.exposeBoolean("unreachable", {
      description: "The owning server agent could not be reached.",
    }),
    instances: t.field({
      type: [ConsoleInstanceRef],
      resolve: (l) => l.instances,
    }),
    supportsTimeline: t.exposeBoolean("supportsTimeline", {
      description:
        "The owning host's agent can narrow a log stream by time " +
        "(`logs.timerange`). False on an older agent, which still streams but " +
        "only honours `tail` - the viewer greys out the time-range control " +
        "rather than offering a window the host would silently ignore.",
    }),
    logMaxDays: t.exposeInt("logMaxDays", {
      description:
        "How far back the time range may reach, in days (instance setting). A " +
        "bound on what may be asked for, not a promise the host still holds it: " +
        "docker rotates its logs by size.",
    }),
  }),
});

const RuntimeContainerRef = builder
  .objectRef<RuntimeContainer>("RuntimeContainer")
  .implement({
    description: "One container of an app, as the host actually has it now.",
    fields: (t) => ({
      name: t.exposeString("name"),
      service: t.exposeString("service"),
      state: t.exposeString("state", {
        description:
          'Runtime state ("running" | "restarting" | "exited" | …), or "" ' +
          "when the owning server agent is too old to report it.",
      }),
      health: t.exposeString("health", {
        description:
          '"healthy" | "unhealthy" | "starting", or "" when nothing checks it, ' +
          "which is not a synonym for healthy. Follows the server agent's own " +
          "check, the one that restarts the app, and Docker's when the image has one.",
      }),
      restartCount: t.exposeInt("restartCount", {
        description: "Times docker has restarted this container.",
      }),
      startedAtUnix: t.exposeInt("startedAtUnix", {
        description:
          "When it last started, epoch seconds. 0 when it has never started, " +
          "or when the owning server agent predates the field - both mean there is no " +
          "uptime to show, never 1970.",
      }),
      running: t.exposeBoolean("running"),
      exposed: t.exposeBoolean("exposed"),
    }),
  });

const AppRuntimeRef = builder.objectRef<AppRuntime>("AppRuntime").implement({
  description:
    "What an app's containers are ACTUALLY doing on the host, read live from " +
    "the owning server agent. `App.status` only records the last thing the control " +
    "plane asked for (deploy / start / stop), so it keeps saying 'active' for " +
    "an app that has been crash-looping since its deploy succeeded.",
  fields: (t) => ({
    total: t.exposeInt("total"),
    running: t.exposeInt("running"),
    restarting: t.exposeInt("restarting"),
    unhealthy: t.exposeInt("unhealthy", {
      description:
        "Containers that are running and failing their own healthcheck - up, " +
        "listening, and broken.",
    }),
    missing: t.exposeStringList("missing", {
      description:
        "Declared services with NO container on the host - the failure the " +
        "running/total counts cannot see, because a container that was never " +
        "created is not there to be counted as stopped.",
    }),
    unreachable: t.exposeBoolean("unreachable", {
      description:
        "The server agent did not answer: the counts are unknown, not zero.",
    }),
    containers: t.field({
      type: [RuntimeContainerRef],
      resolve: (r) => r.containers,
    }),
  }),
});

const OverviewRuntimeRef = builder
  .objectRef<OverviewRuntime>("OverviewRuntime")
  .implement({
    fields: (t) => ({
      total: t.exposeInt("total", { nullable: false }),
      running: t.exposeInt("running", { nullable: false }),
      restarting: t.exposeInt("restarting", { nullable: false }),
      unhealthy: t.exposeInt("unhealthy", { nullable: false }),
      maxRestartCount: t.exposeInt("maxRestartCount", { nullable: false }),
      unhealthyContainers: t.exposeStringList("unhealthyContainers", {
        nullable: false,
      }),
      unreachable: t.exposeBoolean("unreachable", { nullable: false }),
    }),
  });

const OverviewAppStateRef = builder
  .objectRef<OverviewAppState>("OverviewAppState")
  .implement({
    fields: (t) => ({
      appId: t.exposeID("appId", { nullable: false }),
      status: t.field({
        type: AppStatusEnum,
        nullable: false,
        resolve: (state) => state.status,
      }),
      neverDeployed: t.exposeBoolean("neverDeployed", { nullable: false }),
      restartsPaused: t.exposeBoolean("restartsPaused", { nullable: false }),
      runtime: t.field({
        type: OverviewRuntimeRef,
        nullable: true,
        resolve: (state) => state.runtime,
      }),
    }),
  });

const OverviewDatabaseStateRef = builder
  .objectRef<OverviewDatabaseState>("OverviewDatabaseState")
  .implement({
    fields: (t) => ({
      databaseId: t.exposeID("databaseId", { nullable: false }),
      runtime: t.field({
        type: OverviewRuntimeRef,
        nullable: true,
        resolve: (state) => state.runtime,
      }),
    }),
  });

interface ExecResult {
  output: string;
  detach?: boolean;
}

const ExecResultRef = builder.objectRef<ExecResult>("ExecResult").implement({
  description: "Output of an exec'd console command.",
  fields: (t) => ({
    output: t.exposeString("output"),
    detach: t.exposeBoolean("detach", { nullable: true }),
  }),
});

const ShellLabelInputType = builder.inputType("ShellLabelInput", {
  fields: (t) => ({
    appId: t.id({ required: true }),
    containerName: t.string({ required: false }),
  }),
});

const ExecConsoleInputType = builder.inputType("ExecConsoleInput", {
  fields: (t) => ({
    appId: t.id({ required: true }),
    command: t.string({ required: true }),
    containerName: t.string({ required: false }),
  }),
});

const ExecDatabaseConsoleInputType = builder.inputType(
  "ExecDatabaseConsoleInput",
  {
    fields: (t) => ({
      databaseId: t.id({ required: true }),
      command: t.string({ required: true }),
    }),
  },
);

const LogsSnapshotRef = builder
  .objectRef<LogsSnapshot>("LogsSnapshot")
  .implement({
    description: "The tail of a container's output, read once.",
    fields: (t) => ({
      container: t.exposeString("container"),
      text: t.exposeString("text"),
      truncated: t.exposeBoolean("truncated", {
        description: "The output was cut to stay readable.",
      }),
    }),
  });

const logsSnapshotArgs = {
  lines: "How many lines back, at most 500 (default 200).",
  container:
    "One container, by compose service name; defaults to the workload's own.",
};

builder.queryFields((t) => ({
  appLogsSnapshot: t.field({
    type: LogsSnapshotRef,
    authScopes: { capability: "view_logs" },
    description:
      "The tail of an app's container output. An app with replicas reads every replica merged and tagged web-1, web-2.",
    args: {
      appId: t.arg.id({ required: true }),
      lines: t.arg.int({ description: logsSnapshotArgs.lines }),
      container: t.arg.string({ description: logsSnapshotArgs.container }),
    },
    resolve: (_r, { appId, lines, container }) =>
      appLogsSnapshot(appId, {
        lines: lines ?? undefined,
        container: container ?? undefined,
      }),
  }),
  databaseLogsSnapshot: t.field({
    type: LogsSnapshotRef,
    authScopes: { capability: "view_logs" },
    description: "The tail of a database's container output.",
    args: {
      databaseId: t.arg.id({ required: true }),
      lines: t.arg.int({ description: logsSnapshotArgs.lines }),
      container: t.arg.string({ description: logsSnapshotArgs.container }),
    },
    resolve: (_r, { databaseId, lines, container }) =>
      databaseLogsSnapshot(databaseId, {
        lines: lines ?? undefined,
        container: container ?? undefined,
      }),
  }),
  consoleInfo: t.field({
    type: ConsoleInfoRef,
    nullable: true,
    authScopes: { loggedIn: true },
    description: "Attachable instances + default target for an app's console.",
    args: { appId: t.arg.id({ required: true }) },
    resolve: (_r, { appId }) => getConsoleInfo(appId),
  }),
  logsInfo: t.field({
    type: LogsInfoRef,
    nullable: true,
    authScopes: { capability: "view_logs" },
    description: "Lighter instance list for the logs viewer.",
    args: { appId: t.arg.id({ required: true }) },
    resolve: (_r, { appId }) => getLogsInfo(appId),
  }),
  appRuntime: t.field({
    type: AppRuntimeRef,
    nullable: true,
    authScopes: { loggedIn: true },
    description:
      "Live container state for an app, straight from the owning server agent - the " +
      "truth behind the stored status. Polled by the app's status badge.",
    args: { appId: t.arg.id({ required: true }) },
    resolve: (_r, { appId }) => getAppRuntime(appId),
  }),
  overviewAppStates: t.field({
    type: [OverviewAppStateRef],
    nullable: false,
    authScopes: { loggedIn: true },
    description:
      "Batch runtime state for the visible Overview apps. Unknown or inaccessible IDs are omitted.",
    args: { appIds: t.arg.idList({ required: true }) },
    resolve: (_r, { appIds }) => getOverviewAppStates(appIds.map(String)),
  }),
  overviewDatabaseStates: t.field({
    type: [OverviewDatabaseStateRef],
    nullable: false,
    authScopes: { loggedIn: true },
    description:
      "Batch runtime state for a list of databases. Unknown or inaccessible IDs are omitted.",
    args: { databaseIds: t.arg.idList({ required: true }) },
    resolve: (_r, { databaseIds }) =>
      getOverviewDatabaseStates(databaseIds.map(String)),
  }),
  databaseRuntime: t.field({
    type: AppRuntimeRef,
    nullable: true,
    authScopes: { loggedIn: true },
    description:
      "Live container state for a database, straight from the owning server agent. " +
      "Polled by the database's status badge (same shape as appRuntime).",
    args: { databaseId: t.arg.id({ required: true }) },
    resolve: (_r, { databaseId }) => getDatabaseRuntime(databaseId),
  }),
  shellLabel: t.field({
    type: "String",
    authScopes: { loggedIn: true },
    description:
      'The default (or chosen) container\'s shell label, e.g. "/bin/sh" or ' +
      '"raw exec (no shell)".',
    args: { input: t.arg({ type: ShellLabelInputType, required: true }) },
    resolve: (_r, { input }) =>
      getShellLabel(input.appId, input.containerName ?? undefined),
  }),
  databaseConsoleInfo: t.field({
    type: ConsoleInfoRef,
    nullable: true,
    authScopes: { loggedIn: true },
    description:
      "Attachable container + default target for a database's console.",
    args: { databaseId: t.arg.id({ required: true }) },
    resolve: (_r, { databaseId }) => getDatabaseConsoleInfo(databaseId),
  }),
  databaseLogsInfo: t.field({
    type: LogsInfoRef,
    nullable: true,
    authScopes: { capability: "view_logs" },
    description: "Container list for a database's logs viewer.",
    args: { databaseId: t.arg.id({ required: true }) },
    resolve: (_r, { databaseId }) => getDatabaseLogsInfo(databaseId),
  }),
  databaseShellLabel: t.field({
    type: "String",
    authScopes: { loggedIn: true },
    description:
      "The database container's shell label - drives the console's " +
      '"no shell" notice, like shellLabel does for apps.',
    args: { databaseId: t.arg.id({ required: true }) },
    resolve: (_r, { databaseId }) => getDatabaseShellLabel(databaseId),
  }),
}));

builder.mutationFields((t) => ({
  execConsole: t.field({
    type: ExecResultRef,
    authScopes: { capability: "open_app_console" },
    description:
      "Run a command in the app's live container (docker exec). Gated on " +
      "the deploy capability - this is arbitrary code execution.",
    args: { input: t.arg({ type: ExecConsoleInputType, required: true }) },
    resolve: (_r, { input }) =>
      execInContainer(
        input.appId,
        input.command,
        input.containerName ?? undefined,
      ),
  }),
  execDatabaseConsole: t.field({
    type: ExecResultRef,
    authScopes: { capability: "open_database_console" },
    description:
      "Run a command in the database's live container (docker exec). Gated on " +
      "manage_infra - arbitrary code execution inside infrastructure.",
    args: {
      input: t.arg({ type: ExecDatabaseConsoleInputType, required: true }),
    },
    resolve: (_r, { input }) => execInDatabase(input.databaseId, input.command),
  }),
}));
