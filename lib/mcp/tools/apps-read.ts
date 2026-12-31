import * as z from "zod";
import { appId, page, tool, type McpToolDef } from "./tool-def";

export const APP_FIELDS = /* GraphQL */ `
  id
  slug
  name
  status
  productionUrl
  serverId
  projectId
  folderId
  framework
  autoDeploy
  updatedAt
`;

export const DEPLOYMENT_FIELDS = /* GraphQL */ `
  id
  appId
  status
  environment
  branch
  commitSha
  commitMessage
  creator
  createdAt
  readyAt
  buildDurationMs
  canRollback
  rollbackRebuilds
  url
`;

// list_templates is the deprecated name, kept working until the next major (ADR-0052).
const listStoreApps = (deprecated: boolean) => {
  const [op, field, slug] = deprecated
    ? ["McpListTemplates", "templateVariants", "templateSlug"]
    : ["McpListStoreApps", "storeApps", "storeAppSlug"];
  return tool({
    name: deprecated ? "list_templates" : "list_store_apps",
    title: deprecated ? "List templates" : "List App Store apps",
    description: deprecated
      ? "Deprecated: use list_store_apps, which names the slug storeAppSlug."
      : "List the deployable variants of the apps in the App Store: storeAppSlug and variantSlug pick one, inputs lists what create_app_from_store must be given.",
    group: "Apps",
    requires: "view",
    readOnly: true,
    idempotent: true,
    paginate: true,
    input: z.object({
      q: z
        .string()
        .optional()
        .describe(
          "Keep variants whose app, variant, category or description matches.",
        ),
      category: z.string().optional().describe("Filter by category slug."),
      ...page,
    }),
    query: /* GraphQL */ `
      query ${op}($q: String, $category: String) {
        ${field}(q: $q, category: $category) {
          ${slug}
          variantSlug
          name
          variantName
          category
          shortDescription
          docsUrl
          inputs {
            env
            label
            help
            secret
          }
        }
      }
    `,
  });
};

export const APPS_READ: McpToolDef[] = [
  listStoreApps(false),
  listStoreApps(true),
  tool({
    name: "list_apps",
    title: "List apps",
    description:
      "Every app in this team with its live status and URL. The starting point for almost everything.",
    group: "Apps",
    requires: "view",
    readOnly: true,
    idempotent: true,
    paginate: true,
    input: z.object({
      q: z
        .string()
        .optional()
        .describe(
          "Keep only apps whose name, slug or id contains this. Omit for all of them.",
        ),
      ...page,
    }),
    query: /* GraphQL */ `
      query McpListApps($q: String) { apps(q: $q) { ${APP_FIELDS} } }
    `,
  }),
  tool({
    name: "find",
    title: "Find an app or database in any team",
    description:
      "Find apps and databases by name, slug or id across every team this " +
      "connection was granted - the one tool not scoped to a single team. Each " +
      "hit names its team. Case and separators are ignored. 50 of each at most.",
    group: "Apps",
    requires: "view",
    readOnly: true,
    idempotent: true,
    input: z.object({
      q: z.string().describe("Part of a name, slug or id."),
    }),
    query: /* GraphQL */ `
      query McpFind($q: String!) {
        search(q: $q, kinds: [app, database]) {
          apps {
            id
            name
            slug
            status
            productionUrl
            team {
              id
              name
              slug
            }
          }
          databases {
            id
            name
            type
            status
            team {
              id
              name
              slug
            }
          }
        }
      }
    `,
  }),
  tool({
    name: "get_app",
    title: "Get an app",
    description:
      "One app in full, by slug: build settings, source, volumes, resource limits, replicas, automatic restart (restartsPausedAt set means Deplo stopped restarting it) and its latest deployment.",
    group: "Apps",
    requires: "view",
    readOnly: true,
    idempotent: true,
    input: z.object({
      slug: z.string().describe("The app's slug, as returned by list_apps."),
    }),
    query: /* GraphQL */ `
      query McpGetApp($slug: String!) {
        app(slug: $slug) {
          ${APP_FIELDS}
          replicas
          stickySessions
          restartWhenUnresponsive
          restartsPausedAt
          dockerImage
          compose
          store {
            templateSlug
            variantSlug
            version
            autoUpdate
            next { version publishedAt security needsYou message autoFrom }
            nextBlocked notCopied
            last { status phase fromVersion toVersion error automatic startedAt finishedAt canGoBack }
          }
          composeUpArgs
          rollbackKeep
          deployHookEnabled
          domainCount
          source
          resources { memoryMb cpuMilli pidsLimit storageGb }
          volumes { name type mountPath hostPath readOnly }
          latestDeployment { ${DEPLOYMENT_FIELDS} }
        }
      }
    `,
  }),
  tool({
    name: "list_deployments",
    title: "List deployments",
    description:
      "Deployment history, newest first. Filter by app, environment or status to find what failed.",
    group: "Apps",
    requires: "view",
    readOnly: true,
    idempotent: true,
    paginate: true,
    input: z.object({
      appId: appId.optional(),
      status: z
        .enum(["queued", "building", "success", "failed", "cancelled"])
        .optional(),
      ...page,
    }),
    query: /* GraphQL */ `
      query McpListDeployments($appId: ID, $status: DeploymentStatus) {
        deployments(appId: $appId, status: $status) { ${DEPLOYMENT_FIELDS} }
      }
    `,
  }),
  tool({
    name: "get_deployment",
    title: "Get a deployment",
    description:
      "One deployment with its full build log. This is how you find out why a build failed.",
    group: "Apps",
    requires: "view",
    readOnly: true,
    idempotent: true,
    input: z.object({
      id: z.string().describe("The deployment's id, from list_deployments."),
    }),
    query: /* GraphQL */ `
      query McpGetDeployment($id: ID!) {
        deployment(id: $id) {
          ${DEPLOYMENT_FIELDS}
          logs { ts level text }
        }
      }
    `,
  }),
  tool({
    name: "render_compose",
    title: "Render an app's compose file",
    description:
      "The exact Docker Compose Deplo would ship for this app. Read-only: it renders, it does not deploy.",
    group: "Apps",
    requires: "view",
    readOnly: true,
    idempotent: true,
    input: z.object({ appId }),
    query: /* GraphQL */ `
      mutation McpRenderCompose($appId: ID!) {
        renderComposeStack(id: $appId)
      }
    `,
  }),
];
