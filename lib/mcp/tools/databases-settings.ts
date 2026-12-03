import * as z from "zod";
import { databaseId, serverId, tool, type McpToolDef } from "./tool-def";
import { runSteps, stepsFor, type Step } from "./steps";
import type { GraphQLContext } from "../../graphql/context";

const DATABASE_FIELDS_SETTINGS = /* GraphQL */ `
  id
  name
  type
  version
  status
  serverId
  environmentId
  exposedPublicly
  exposedPort
  customImage
  customCommand
  mounts {
    filePath
    mountPath
  }
`;

const DATABASE_SETTINGS_INPUT = z.object({
  databaseId,
  name: z.string().optional().describe("Display name. Its host name stays."),
  version: z
    .string()
    .optional()
    .describe(
      "Another engine version, applied on the next redeploy; a major-version jump may need a restore.",
    ),
  customImage: z.string().optional().describe("Run a custom image instead."),
  customCommand: z.string().optional(),
  resources: z
    .object({
      memoryMb: z.number().int().optional(),
      cpuMilli: z.number().int().optional(),
      storageGb: z.number().int().optional(),
      pidsLimit: z.number().int().optional(),
    })
    .optional()
    .describe(
      "Caps applied on the next redeploy. A field left out stays unlimited.",
    ),
  environmentId: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Place it in a project's environment (null: team top level), which decides the apps it shares a network with. Refused while an app is connected.",
    ),
  exposedPublicly: z
    .boolean()
    .optional()
    .describe("Publish it on a host port (with exposedPort), or stop."),
  exposedPort: z.number().int().optional(),
  serverId: z
    .string()
    .optional()
    .describe("Move it to this server, which copies its data there."),
});

type DatabaseSettingsArgs = z.infer<typeof DATABASE_SETTINGS_INPUT>;

const given = (v: unknown) => v !== undefined;

const DATABASE_EXPOSURE = /* GraphQL */ `
  query McpDatabaseExposure($id: String!) {
    database(id: $id) {
      exposedPublicly
      exposedPort
    }
  }
`;

export const DATABASE_SETTING_STEPS: Step<DatabaseSettingsArgs>[] = [
  {
    key: "name",
    when: (a) => given(a.name),
    variables: (a) => ({ id: a.databaseId, name: a.name }),
    query: /* GraphQL */ `
      mutation McpRenameDatabase($id: String!, $name: String!) {
        renameDatabase(id: $id, name: $name) {
          id
          name
        }
      }
    `,
  },
  {
    key: "image",
    when: (a) =>
      given(a.version) || given(a.customImage) || given(a.customCommand),
    variables: (a) => ({
      id: a.databaseId,
      input: {
        version: a.version,
        customImage: a.customImage,
        customCommand: a.customCommand,
      },
    }),
    query: /* GraphQL */ `
      mutation McpSetDatabaseImage(
        $id: String!
        $input: UpdateDatabaseImageInput!
      ) {
        updateDatabaseImage(id: $id, input: $input) {
          id
          version
          customImage
          customCommand
        }
      }
    `,
  },
  {
    key: "resources",
    when: (a) => given(a.resources),
    variables: (a) => ({ id: a.databaseId, limits: a.resources }),
    query: /* GraphQL */ `
      mutation McpSetDatabaseResources(
        $id: String!
        $limits: ResourceLimitsInput!
      ) {
        updateDatabaseResources(id: $id, limits: $limits) {
          id
          resources {
            memoryMb
            cpuMilli
            storageGb
            pidsLimit
          }
        }
      }
    `,
  },
  {
    key: "environment",
    when: (a) => given(a.environmentId),
    variables: (a) => ({ id: a.databaseId, environmentId: a.environmentId }),
    query: /* GraphQL */ `
      mutation McpMoveDatabase($id: String!, $environmentId: ID) {
        moveDatabaseToEnvironment(id: $id, environmentId: $environmentId)
      }
    `,
  },
  {
    key: "placement",
    when: (a) =>
      given(a.exposedPublicly) || given(a.exposedPort) || given(a.serverId),
    variables: (a) => ({
      id: a.databaseId,
      input: {
        exposedPublicly: a.exposedPublicly,
        exposedPort: a.exposedPort,
        serverId: a.serverId,
      },
    }),
    query: /* GraphQL */ `
      mutation McpUpdateDatabase($id: String!, $input: UpdateDatabaseInput!) {
        updateDatabase(id: $id, input: $input) {
          id
          serverId
          exposedPublicly
          exposedPort
        }
      }
    `,
  },
];

// A move or a port alone keeps the database as public or private as it is now.
async function withExposure(
  a: DatabaseSettingsArgs,
  ctx: GraphQLContext,
): Promise<DatabaseSettingsArgs> {
  stepsFor(DATABASE_SETTING_STEPS, a);
  if (given(a.exposedPublicly) || !(given(a.serverId) || given(a.exposedPort)))
    return a;
  const { runGraphql } = await import("../execute");
  const { data, error } = await runGraphql(
    DATABASE_EXPOSURE,
    { id: a.databaseId },
    ctx,
  );
  if (error) throw new Error(error);
  const now = (
    data as {
      database: { exposedPublicly: boolean; exposedPort: number | null } | null;
    } | null
  )?.database;
  if (!now) throw new Error("No such database in this team.");
  if (given(a.exposedPort) && !now.exposedPublicly)
    throw new Error(
      "This database is private: pass exposedPublicly: true with exposedPort to publish it.",
    );
  return {
    ...a,
    exposedPublicly: now.exposedPublicly,
    exposedPort: a.exposedPort ?? now.exposedPort ?? undefined,
  };
}

export const DATABASES_SETTINGS: McpToolDef[] = [
  tool({
    name: "update_database",
    title: "Change a database's settings",
    description:
      "Change any of a database's settings in one call: name, engine version or image, resources, environment, public port, or server (a move copies its data). Only what you pass changes.",
    group: "Databases",
    requires: "configure_databases",
    idempotent: true,
    input: DATABASE_SETTINGS_INPUT,
    query: "",
    documents: [
      DATABASE_EXPOSURE,
      ...DATABASE_SETTING_STEPS.map((s) => s.query),
    ],
    run: async (a, ctx) =>
      runSteps(DATABASE_SETTING_STEPS, await withExposure(a, ctx), ctx),
  }),
  tool({
    name: "set_database_config_files",
    title: "Set a database's config files",
    description:
      "Files Deplo writes and mounts into the database container, e.g. a postgresql.conf. The whole list at once; applied with a reroute.",
    group: "Databases",
    requires: "configure_databases",
    idempotent: true,
    destructive: true,
    input: z.object({
      databaseId,
      mounts: z.array(
        z.object({
          filePath: z.string().describe("Name of the file Deplo keeps."),
          mountPath: z.string().describe("Where it appears in the container."),
          content: z.string(),
        }),
      ),
    }),
    variables: (a) => ({ id: a.databaseId, mounts: a.mounts }),
    query: /* GraphQL */ `
      mutation McpSetDatabaseMounts(
        $id: String!
        $mounts: [DatabaseMountInput!]!
      ) {
        setDatabaseMounts(id: $id, mounts: $mounts) { ${DATABASE_FIELDS_SETTINGS} }
      }
    `,
  }),
  tool({
    name: "check_host_ports",
    title: "Check whether host ports are free",
    description:
      "Ask a server which of these ports are already in use, before exposing a database or publishing an app port.",
    group: "Databases",
    requires: "create_databases",
    readOnly: true,
    idempotent: true,
    input: z.object({
      serverId,
      ports: z.array(z.number().int()).min(1),
    }),
    query: /* GraphQL */ `
      query McpHostPorts($serverId: ID!, $ports: [Int!]!) {
        hostPortsInUse(serverId: $serverId, ports: $ports) {
          checked
          inUse
          reason
        }
      }
    `,
  }),
];
