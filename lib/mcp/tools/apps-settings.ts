import * as z from "zod";
import { appId, CRON_KIND, tool, type McpToolDef } from "./tool-def";
import { runSteps, type Step } from "./steps";

const APP_FIELDS_SETTINGS = /* GraphQL */ `
  id
  slug
  name
  framework
  frameworkDetected
  buildServerId
  buildFallback
  rollbackKeep
  deployHookEnabled
  replicas
  stickySessions
  composeUpArgs
  ports {
    published
    target
    protocol
  }
  healthCheck {
    type
    path
    port
    command
    intervalS
    timeoutS
    retries
    startPeriodS
  }
`;

const APP_SETTINGS_INPUT = z.object({
  appId,
  name: z
    .string()
    .optional()
    .describe("Display name. The slug and URLs do not move."),
  build: z
    .object({
      buildMethod: z
        .enum(["auto", "railpack", "dockerfile", "compose"])
        .optional()
        .describe(
          "auto: Deplo picks on every deploy - the Dockerfile, else the Compose file, else Railpack.",
        ),
      buildCommand: z.string().optional(),
      installCommand: z.string().optional(),
      startCommand: z.string().optional(),
      rootDir: z.string().optional(),
      outputDir: z.string().optional(),
      runtimeVersion: z.string().optional(),
      port: z.number().int().optional(),
      buildCache: z.boolean().optional(),
    })
    .optional()
    .describe(
      "Build method, commands, root directory, runtime version or exposed port.",
    ),
  resources: z
    .object({
      memoryMb: z.number().int().optional(),
      cpuMilli: z.number().int().optional(),
      pidsLimit: z.number().int().optional(),
      storageGb: z.number().int().optional(),
    })
    .optional()
    .describe("Caps on memory, CPU, PIDs or disk."),
  autoDeploy: z
    .boolean()
    .optional()
    .describe("Whether a push to the tracked branch deploys on its own."),
  framework: z
    .string()
    .nullable()
    .optional()
    .describe("Pin a framework preset; null goes back to auto-detection."),
  healthCheck: z
    .object({
      type: z.enum(["http", "command"]),
      path: z.string().optional(),
      port: z.number().int().optional(),
      command: z.string().optional(),
      intervalS: z.number().int().default(30),
      timeoutS: z.number().int().default(10),
      retries: z.number().int().default(3),
      startPeriodS: z.number().int().default(30),
    })
    .nullable()
    .optional()
    .describe(
      "How Deplo decides a container is healthy: an HTTP path or a command. Null removes it.",
    ),
  restartWhenUnresponsive: z
    .boolean()
    .optional()
    .describe(
      "Restart the app after 3 failed checks in a row (its health check, or GET / when it has a domain).",
    ),
  replicas: z
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe(
      "1 to 10, single-image apps only. Refused with a volume or a published port; a deploy briefly uses twice the memory.",
    ),
  stickySessions: z
    .boolean()
    .optional()
    .describe("With replicas: a cookie keeps each visitor on one replica."),
  rollbackKeep: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      "How many past images stay so rollback_deployment needs no rebuild.",
    ),
  buildServerId: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Build on this server (from list_build_servers); null is Automatic.",
    ),
  buildFallback: z
    .boolean()
    .optional()
    .describe(
      "Only with buildServerId: fall back to other servers when it cannot build.",
    ),
  composeUpArgs: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Flags appended to docker compose up, e.g. --force-recreate. Null clears them.",
    ),
  deployHookEnabled: z
    .boolean()
    .optional()
    .describe(
      "Whether the deploy-hook URL accepts calls. The URL is never shown over MCP.",
    ),
  consoleEnabled: z
    .boolean()
    .optional()
    .describe(
      "Whether members holding open_app_console may open a shell in its containers.",
    ),
});

type AppSettingsArgs = z.infer<typeof APP_SETTINGS_INPUT>;

const given = (v: unknown) => v !== undefined;

export const APP_SETTING_STEPS: Step<AppSettingsArgs>[] = [
  {
    key: "name",
    when: (a) => given(a.name),
    variables: (a) => ({ id: a.appId, name: a.name }),
    query: /* GraphQL */ `
      mutation McpRenameApp($id: String!, $name: String!) {
        renameApp(id: $id, name: $name) {
          id
          slug
          name
        }
      }
    `,
  },
  {
    key: "build",
    when: (a) => given(a.build),
    variables: (a) => ({ id: a.appId, build: a.build }),
    query: /* GraphQL */ `
      mutation McpUpdateAppBuild($id: String!, $build: BuildConfigInput!) {
        updateAppBuild(id: $id, build: $build) {
          id
          slug
        }
      }
    `,
  },
  {
    key: "resources",
    when: (a) => given(a.resources),
    variables: (a) => ({ id: a.appId, limits: a.resources }),
    query: /* GraphQL */ `
      mutation McpSetAppResources($id: String!, $limits: ResourceLimitsInput!) {
        updateAppResources(id: $id, limits: $limits) {
          id
          slug
          resources {
            memoryMb
            cpuMilli
            pidsLimit
            storageGb
          }
        }
      }
    `,
  },
  {
    key: "autoDeploy",
    when: (a) => given(a.autoDeploy),
    variables: (a) => ({ id: a.appId, value: a.autoDeploy }),
    query: /* GraphQL */ `
      mutation McpSetAutoDeploy($id: String!, $value: Boolean!) {
        setAppAutoDeploy(id: $id, value: $value) {
          id
          slug
          autoDeploy
        }
      }
    `,
  },
  {
    key: "framework",
    when: (a) => given(a.framework),
    variables: (a) => ({ id: a.appId, framework: a.framework }),
    query: /* GraphQL */ `
      mutation McpSetAppFramework($id: String!, $framework: String) {
        setAppFramework(id: $id, framework: $framework) {
          id
          slug
          framework
          frameworkDetected
        }
      }
    `,
  },
  {
    key: "healthCheck",
    when: (a) => given(a.healthCheck),
    variables: (a) => ({ id: a.appId, input: a.healthCheck }),
    query: /* GraphQL */ `
      mutation McpSetHealthCheck($id: String!, $input: HealthCheckInput) {
        updateAppHealthCheck(id: $id, input: $input) {
          id
          slug
          healthCheck {
            type
            path
            port
            command
            intervalS
            timeoutS
            retries
            startPeriodS
          }
        }
      }
    `,
  },
  {
    key: "restartWhenUnresponsive",
    when: (a) => given(a.restartWhenUnresponsive),
    variables: (a) => ({ id: a.appId, value: a.restartWhenUnresponsive }),
    query: /* GraphQL */ `
      mutation McpSetRestartWhenUnresponsive($id: String!, $value: Boolean!) {
        setAppRestartWhenUnresponsive(id: $id, value: $value) {
          id
          slug
          restartWhenUnresponsive
          restartsPausedAt
        }
      }
    `,
  },
  {
    key: "replicas",
    when: (a) => given(a.replicas),
    variables: (a) => ({ id: a.appId, value: a.replicas }),
    query: /* GraphQL */ `
      mutation McpSetAppReplicas($id: String!, $value: Int!) {
        setAppReplicas(id: $id, value: $value) {
          id
          slug
          replicas
        }
      }
    `,
  },
  {
    key: "stickySessions",
    when: (a) => given(a.stickySessions),
    variables: (a) => ({ id: a.appId, value: a.stickySessions }),
    query: /* GraphQL */ `
      mutation McpSetAppStickySessions($id: String!, $value: Boolean!) {
        setAppStickySessions(id: $id, value: $value) {
          id
          slug
          stickySessions
        }
      }
    `,
  },
  {
    key: "rollbackKeep",
    when: (a) => given(a.rollbackKeep),
    variables: (a) => ({ id: a.appId, count: a.rollbackKeep }),
    query: /* GraphQL */ `
      mutation McpSetRollbackKeep($id: String!, $count: Int!) {
        setAppRollbackKeep(id: $id, count: $count) {
          id
          slug
          rollbackKeep
        }
      }
    `,
  },
  {
    key: "buildServer",
    when: (a) => given(a.buildServerId) || given(a.buildFallback),
    // The mutation reads an absent buildServerId as Automatic, so a lone buildFallback would reset it.
    refuse: (a) =>
      given(a.buildServerId)
        ? null
        : "buildFallback goes with buildServerId: pass the server too (null is Automatic).",
    variables: (a) => ({
      id: a.appId,
      buildServerId: a.buildServerId,
      buildFallback: a.buildFallback,
    }),
    query: /* GraphQL */ `
      mutation McpSetBuildServer(
        $id: String!
        $buildServerId: String
        $buildFallback: Boolean
      ) {
        setAppBuildServer(
          id: $id
          buildServerId: $buildServerId
          buildFallback: $buildFallback
        ) {
          id
          slug
          buildServerId
          buildFallback
        }
      }
    `,
  },
  {
    key: "composeUpArgs",
    when: (a) => given(a.composeUpArgs),
    variables: (a) => ({ id: a.appId, value: a.composeUpArgs }),
    query: /* GraphQL */ `
      mutation McpSetComposeArgs($id: String!, $value: String) {
        setAppComposeUpArgs(id: $id, value: $value) {
          id
          slug
          composeUpArgs
        }
      }
    `,
  },
  {
    key: "deployHookEnabled",
    when: (a) => given(a.deployHookEnabled),
    variables: (a) => ({ id: a.appId, value: a.deployHookEnabled }),
    query: /* GraphQL */ `
      mutation McpSetDeployHook($id: String!, $value: Boolean!) {
        setAppDeployHookEnabled(id: $id, value: $value) {
          id
          slug
          deployHookEnabled
        }
      }
    `,
  },
  {
    key: "consoleEnabled",
    when: (a) => given(a.consoleEnabled),
    variables: (a) => ({ appId: a.appId, enabled: a.consoleEnabled }),
    query: /* GraphQL */ `
      mutation McpSetConsoleEnabled($appId: String!, $enabled: Boolean!) {
        setConsoleEnabled(appId: $appId, enabled: $enabled)
      }
    `,
  },
];

export const APPS_SETTINGS: McpToolDef[] = [
  tool({
    name: "get_app_runtime",
    title: "Get an app's containers",
    description:
      "The live containers of an app or database: how many run, restart or are unhealthy, and each one's state.",
    group: "Apps",
    requires: "view",
    readOnly: true,
    idempotent: true,
    input: z.object({
      id: z.string().describe("The app's or database's id."),
      kind: CRON_KIND,
    }),
    variables: (a) => ({ id: a.id, isDatabase: a.kind === "database" }),
    query: /* GraphQL */ `
      query McpRuntime($id: String!, $isDatabase: Boolean!) {
        appRuntime(appId: $id) @skip(if: $isDatabase) {
          total
          running
          restarting
          unhealthy
          unreachable
          missing
          containers {
            name
            service
            state
            health
            running
            restartCount
          }
        }
        databaseRuntime(databaseId: $id) @include(if: $isDatabase) {
          total
          running
          restarting
          unhealthy
          unreachable
          missing
          containers {
            name
            service
            state
            health
            running
            restartCount
          }
        }
      }
    `,
  }),
  tool({
    name: "update_app_settings",
    title: "Change an app's settings",
    description:
      "Change any of an app's settings in one call: name, build, resources, health check, replicas, auto-deploy and the rest below. Only what you pass changes; most apply on the next deploy.",
    group: "Apps",
    requires: "configure_apps",
    idempotent: true,
    input: APP_SETTINGS_INPUT,
    query: "",
    documents: APP_SETTING_STEPS.map((s) => s.query),
    run: (a, ctx) => runSteps(APP_SETTING_STEPS, a, ctx),
  }),
  tool({
    name: "set_env",
    title: "Replace an app's environment variables",
    description:
      "Rewrite the app's whole variable list at once: what is not in the list is removed. Use set_env_var to change one.",
    group: "Environment",
    requires: "manage_env",
    idempotent: true,
    destructive: true,
    input: z.object({
      appId,
      entries: z.array(z.object({ key: z.string(), value: z.string() })),
      defaultTargets: z
        .array(z.enum(["production", "preview"]))
        .optional()
        .describe("Where new keys are injected. Default both."),
    }),
    query: /* GraphQL */ `
      mutation McpSetEnv(
        $appId: String!
        $entries: [EnvEntryInput!]!
        $defaultTargets: [EnvTarget!]
      ) {
        setAppEnv(
          appId: $appId
          entries: $entries
          defaultTargets: $defaultTargets
        )
      }
    `,
  }),
  tool({
    name: "set_app_ports",
    title: "Publish ports on the host",
    description:
      "Expose container ports directly on the server (TCP/UDP), bypassing Traefik. The whole list at once; empty unpublishes all.",
    group: "Apps",
    requires: "configure_apps",
    destructive: true,
    idempotent: true,
    input: z.object({
      appId,
      ports: z.array(
        z.object({
          published: z.number().int().describe("Host port."),
          target: z.number().int().describe("Container port."),
          protocol: z.enum(["tcp", "udp"]).optional(),
        }),
      ),
    }),
    variables: (a) => ({ id: a.appId, ports: a.ports }),
    query: /* GraphQL */ `
      mutation McpSetAppPorts($id: String!, $ports: [PublishedPortInput!]!) {
        setAppPorts(id: $id, ports: $ports) { ${APP_FIELDS_SETTINGS} }
      }
    `,
  }),
  tool({
    name: "list_build_servers",
    title: "List servers that can build",
    description: "The servers an app may be built on, with their architecture.",
    group: "Apps",
    requires: "view",
    readOnly: true,
    idempotent: true,
    input: z.object({}),
    query: /* GraphQL */ `
      query McpBuildServers {
        buildServerChoices {
          id
          name
          hostArch
          buildOnly
          buildFallback
          isDeploHost
        }
      }
    `,
  }),
  tool({
    name: "clear_app_build_cache",
    title: "Clear an app's build cache",
    description:
      "Drop the cached build layers so the next deploy starts from scratch. The fix for a build that keeps reusing a stale step.",
    group: "Apps",
    requires: "configure_apps",
    idempotent: true,
    input: z.object({ appId }),
    variables: (a) => ({ id: a.appId }),
    query: /* GraphQL */ `
      mutation McpClearBuildCache($id: String!) {
        clearAppBuildCache(id: $id) {
          id
          slug
        }
      }
    `,
  }),
  tool({
    name: "read_app_file",
    title: "Read a file from an app's storage",
    description:
      "Read a text file from the app's persistent files directory (the one mounted into its containers). Binary files are refused.",
    group: "Apps",
    requires: "configure_apps",
    readOnly: true,
    idempotent: true,
    input: z.object({
      appId,
      path: z.string().describe("Path inside the app's files directory."),
    }),
    query: /* GraphQL */ `
      query McpReadAppFile($appId: String!, $path: String!) {
        appStorageFile(appId: $appId, path: $path) {
          path
          state
          text
        }
      }
    `,
  }),
  tool({
    name: "write_app_file",
    title: "Write a file into an app's storage",
    description:
      "Create or overwrite a text file in the app's persistent files directory, e.g. a config the containers read.",
    group: "Apps",
    requires: "configure_apps",
    idempotent: true,
    destructive: true,
    input: z.object({
      appId,
      path: z.string(),
      content: z.string(),
    }),
    query: /* GraphQL */ `
      mutation McpWriteAppFile(
        $appId: String!
        $path: String!
        $content: String!
      ) {
        writeAppFile(appId: $appId, path: $path, content: $content)
      }
    `,
  }),
  tool({
    name: "delete_deployments",
    title: "Delete deployment records",
    description:
      "Remove past deployments from an app's history (their kept images go with them). Pass ids, or filters for a bulk delete.",
    group: "Deployments",
    requires: "delete_apps",
    destructive: true,
    input: z.object({
      ids: z.array(z.string()).optional().describe("Specific deployments."),
      appId: z
        .string()
        .optional()
        .describe("Bulk: every deployment of this app."),
      status: z
        .enum(["queued", "building", "ready", "error", "canceled"])
        .optional()
        .describe("Bulk: only this status."),
    }),
    variables: (a) => {
      if (!a.ids?.length && !a.appId)
        throw new Error("Pass ids, or an appId for a bulk delete.");
      return {
        ids: a.ids ?? [],
        appId: a.appId,
        status: a.status,
        byIds: Boolean(a.ids?.length),
        bulk: !a.ids?.length,
      };
    },
    query: /* GraphQL */ `
      mutation McpDeleteDeployments(
        $ids: [ID!]!
        $appId: ID
        $status: DeploymentStatus
        $byIds: Boolean!
        $bulk: Boolean!
      ) {
        deleteDeployments(ids: $ids) @include(if: $byIds)
        deleteAllDeployments(appId: $appId, status: $status) @include(if: $bulk)
      }
    `,
  }),
];
