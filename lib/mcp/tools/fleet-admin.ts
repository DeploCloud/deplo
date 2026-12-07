import * as z from "zod";
import { serverId, tool, type McpToolDef } from "./tool-def";

const SERVER_ROW = /* GraphQL */ `
  id
  name
  host
  role
  type
  status
  allTeams
  buildFallback
  generatedAddressFamily
  preferredAddress
  deployConcurrency
  agentVersion
  isDeploHost
  connectedFrom
`;

export const FLEET: McpToolDef[] = [
  tool({
    name: "add_server",
    title: "Register a new server",
    description:
      "Add a machine to the fleet. Its install command carries a one-time token, so it is never returned here: the person copies it from Show install command on the server's page.",
    group: "Servers",
    requires: "instanceAdmin",
    input: z.object({
      name: z.string(),
      allTeams: z.boolean().optional().describe("Usable by every team."),
      teamIds: z.array(z.string()).optional(),
      buildOnly: z.boolean().optional(),
      storageOnly: z.boolean().optional(),
      acceptUnencrypted: z
        .boolean()
        .optional()
        .describe(
          "Required on an http Deplo: the install travels unencrypted.",
        ),
    }),
    variables: (a) => ({ input: a }),
    query: /* GraphQL */ `
      mutation McpAddServer($input: AddServerInput!) {
        addServer(input: $input) {
          server { ${SERVER_ROW} }
        }
      }
    `,
  }),
  tool({
    name: "remove_server",
    title: "Remove a server",
    description:
      "Take a server out of the fleet. Refused while apps still run on it; the agent is uninstalled by the reaper afterwards.",
    group: "Servers",
    requires: "instanceAdmin",
    destructive: true,
    input: z.object({ serverId }),
    variables: (a) => ({ id: a.serverId }),
    query: /* GraphQL */ `
      mutation McpRemoveServer($id: ID!) {
        removeServer(id: $id) {
          warning
        }
      }
    `,
  }),
  tool({
    name: "update_server",
    title: "Change a server's role, teams or limits",
    description:
      "Any of: role, teams, build fallback, the address its generated domains carry (its IPv4 or IPv6 read automatically, or one typed), deploy concurrency, timezone.",
    group: "Servers",
    requires: "instanceAdmin",
    idempotent: true,
    input: z.object({
      serverId,
      role: z.enum(["everything", "build", "storage"]).optional(),
      allTeams: z.boolean().optional(),
      teamIds: z.array(z.string()).optional(),
      buildFallback: z.boolean().optional(),
      addressFamily: z
        .enum(["ipv4", "ipv6", "automatic"])
        .optional()
        .describe(
          "Generated domains on its IPv4 or IPv6, read automatically; automatic picks IPv4 when the host has one.",
        ),
      preferredAddress: z
        .string()
        .optional()
        .describe(
          'An IPv4 or public IPv6 typed by hand for its generated domains; "automatic" reads it again.',
        ),
      deployConcurrency: z.number().int().optional(),
      timezone: z.string().optional().describe("IANA zone."),
    }),
    variables: (a) => ({
      id: a.serverId,
      role: a.role ?? "everything",
      teams: {
        serverId: a.serverId,
        allTeams: a.allTeams ?? false,
        teamIds: a.teamIds,
      },
      buildFallback: a.buildFallback,
      family: a.addressFamily === "automatic" ? null : a.addressFamily,
      address: a.preferredAddress === "automatic" ? null : a.preferredAddress,
      concurrency: a.deployConcurrency ?? 1,
      timezone: a.timezone ?? "",
      setRole: a.role !== undefined,
      setTeams: a.allTeams !== undefined || a.teamIds !== undefined,
      setFallback: a.buildFallback !== undefined,
      setFamily: a.addressFamily !== undefined,
      setAddress: a.preferredAddress !== undefined,
      setConcurrency: a.deployConcurrency !== undefined,
      setTimezone: a.timezone !== undefined,
    }),
    query: /* GraphQL */ `
      mutation McpUpdateServer(
        $id: ID!
        $role: ServerRole!
        $teams: SetServerTeamsInput!
        $buildFallback: Boolean
        $family: AddressFamily
        $address: String
        $concurrency: Int!
        $timezone: String!
        $setRole: Boolean!
        $setTeams: Boolean!
        $setFallback: Boolean!
        $setFamily: Boolean!
        $setAddress: Boolean!
        $setConcurrency: Boolean!
        $setTimezone: Boolean!
      ) {
        setServerRole(id: $id, role: $role) @include(if: $setRole) {
          id
          role
        }
        setServerTeams(input: $teams) @include(if: $setTeams) {
          id
          allTeams
        }
        setServerBuildFallback(id: $id, buildFallback: $buildFallback)
          @include(if: $setFallback) {
          id
          buildFallback
        }
        setServerAddressFamily(id: $id, family: $family)
          @include(if: $setFamily)
        setServerPreferredAddress(id: $id, address: $address)
          @include(if: $setAddress)
        setServerDeployConcurrency(id: $id, concurrency: $concurrency)
          @include(if: $setConcurrency) {
          id
          deployConcurrency
        }
        setServerTimezone(id: $id, timezone: $timezone)
          @include(if: $setTimezone) {
          timezone
        }
      }
    `,
  }),
  tool({
    name: "get_server_host_info",
    title: "Read a server's host facts",
    description:
      "Ask the server about itself: OS, kernel, CPU, memory, disk, Docker version, timezone and uptime.",
    group: "Servers",
    requires: "instanceAdmin",
    idempotent: true,
    input: z.object({ serverId }),
    variables: (a) => ({ id: a.serverId }),
    query: /* GraphQL */ `
      mutation McpHostInfo($id: ID!) {
        checkServerHostInfo(id: $id) {
          osPretty
          kernel
          arch
          cpuModel
          cpuCores
          memTotalBytes
          diskTotalBytes
          diskUsedBytes
          dockerVersion
          timezone
          uptimeSec
        }
      }
    `,
  }),
];
