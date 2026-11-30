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
      "Add a machine to the fleet. Returns the one-line install command to run on it once; it carries an enrolment token. No address is taken: Deplo finds the server's addresses itself.",
    group: "Servers",
    requires: "instanceAdmin",
    input: z.object({
      name: z.string(),
      allTeams: z.boolean().optional().describe("Usable by every team."),
      teamIds: z.array(z.string()).optional(),
      buildOnly: z.boolean().optional(),
      storageOnly: z.boolean().optional(),
    }),
    variables: (a) => ({ input: a }),
    query: /* GraphQL */ `
      mutation McpAddServer($input: AddServerInput!) {
        addServer(input: $input) {
          server { ${SERVER_ROW} }
          installCommand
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
      mutation McpRemoveServer($id: String!) {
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
      role: z.string().optional(),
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
      role: a.role ?? "",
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
        $id: String!
        $role: String!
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
      mutation McpHostInfo($id: String!) {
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
  tool({
    name: "uninstall_server_agent",
    title: "Uninstall a server's agent",
    description:
      "Remove the Deplo agent from a machine that has already been taken out of service.",
    group: "Servers",
    requires: "instanceAdmin",
    destructive: true,
    input: z.object({ serverId }),
    variables: (a) => ({ id: a.serverId }),
    query: /* GraphQL */ `
      mutation McpUninstallAgent($id: String!) {
        uninstallServerAgent(id: $id) {
          removed
          warning
          error
        }
      }
    `,
  }),
  tool({
    name: "list_certificates",
    title: "List uploaded TLS certificates",
    description:
      "Every certificate an instance admin uploaded: names, expiry, teams and the domains it serves.",
    group: "Servers",
    requires: "instanceAdmin",
    readOnly: true,
    input: z.object({}),
    variables: () => ({}),
    query: /* GraphQL */ `
      query McpCertificates {
        certificates {
          id
          subject
          domains
          notAfter
          expiresInDays
          allTeams
          teamIds
          keptOn
          usedBy {
            domain
            appName
            teamName
          }
        }
      }
    `,
  }),
  tool({
    name: "add_certificate",
    title: "Upload a custom TLS certificate",
    description:
      "Upload your own certificate and key, for a domain Let's Encrypt cannot issue. Deplo installs it on every server that serves a domain it covers; one for the same names is replaced.",
    group: "Servers",
    requires: "instanceAdmin",
    input: z.object({
      certificate: z.string().describe("PEM chain."),
      privateKey: z.string().describe("PEM key."),
    }),
    variables: (a) => ({
      input: { certificate: a.certificate, privateKey: a.privateKey },
    }),
    query: /* GraphQL */ `
      mutation McpAddCertificate($input: CertificateInput!) {
        addCertificate(input: $input) {
          id
          subject
          domains
          notAfter
          expiresInDays
        }
      }
    `,
  }),
  tool({
    name: "remove_certificate",
    title: "Delete a custom TLS certificate",
    description:
      "Delete an uploaded certificate. Refused while domains still use it.",
    group: "Servers",
    requires: "instanceAdmin",
    destructive: true,
    input: z.object({ certificateId: z.string() }),
    variables: (a) => ({ id: a.certificateId }),
    query: /* GraphQL */ `
      mutation McpRemoveCertificate($id: String!) {
        removeCertificate(id: $id) {
          id
          subject
        }
      }
    `,
  }),
  tool({
    name: "set_certificate_teams",
    title: "Share a TLS certificate with teams",
    description:
      "Choose which teams may use an uploaded certificate: all of them, or the listed ones.",
    group: "Servers",
    requires: "instanceAdmin",
    idempotent: true,
    input: z.object({
      certificateId: z.string(),
      allTeams: z.boolean(),
      teamIds: z.array(z.string()).default([]),
    }),
    variables: (a) => ({
      id: a.certificateId,
      access: { allTeams: a.allTeams, teamIds: a.teamIds },
    }),
    query: /* GraphQL */ `
      mutation McpSetCertificateTeams(
        $id: String!
        $access: CertificateAccessInput!
      ) {
        setCertificateTeams(id: $id, access: $access) {
          id
          allTeams
          teamIds
        }
      }
    `,
  }),
  tool({
    name: "set_certificate_email",
    title: "Set the Let's Encrypt account email",
    description:
      "The email every server's certificate account is registered with.",
    group: "Servers",
    requires: "instanceAdmin",
    idempotent: true,
    input: z.object({ email: z.string() }),
    query: /* GraphQL */ `
      mutation McpSetCertificateEmail($email: String!) {
        setCertificateEmail(email: $email) {
          serverName
          email
          unavailable
        }
      }
    `,
  }),
  tool({
    name: "get_docker_cleanup_policy",
    title: "Read the Docker cleanup policy",
    description:
      "Whether automatic cleanup runs, on what schedule, which scopes, and which servers are excluded.",
    group: "Servers",
    requires: "instanceAdmin",
    readOnly: true,
    idempotent: true,
    input: z.object({}),
    query: /* GraphQL */ `
      query McpCleanupPolicy {
        dockerCleanupPolicy {
          enabled
          schedule
          scopes
          keepImagesPerApp
          minAgeHours
          excludedServerIds
          updatedAt
        }
      }
    `,
  }),
  tool({
    name: "update_docker_cleanup_policy",
    title: "Change the Docker cleanup policy",
    description:
      "Set the whole policy at once: on/off, cron schedule, scopes, images kept per app, minimum age for caches, excluded servers.",
    group: "Servers",
    requires: "instanceAdmin",
    idempotent: true,
    input: z.object({
      enabled: z.boolean(),
      schedule: z.string().describe("5-field cron."),
      scopes: z.array(
        z.enum([
          "unused_app_images",
          "unused_pulled_images",
          "dangling_images",
          "build_cache",
          "orphan_volumes",
          "leftover_networks",
          "leftover_app_files",
        ]),
      ),
      keepImagesPerApp: z.number().int().min(1),
      minAgeHours: z.number().int().min(0),
      excludedServerIds: z.array(z.string()).optional(),
    }),
    variables: (a) => ({ input: a }),
    query: /* GraphQL */ `
      mutation McpUpdateCleanupPolicy($input: UpdateDockerCleanupPolicyInput!) {
        updateDockerCleanupPolicy(input: $input) {
          enabled
          schedule
          scopes
          keepImagesPerApp
          minAgeHours
          excludedServerIds
        }
      }
    `,
  }),
  tool({
    name: "set_server_cleanup_excluded",
    title: "Exclude a server from Docker cleanup",
    description: "Skip (or include again) one server in the cleanup runs.",
    group: "Servers",
    requires: "instanceAdmin",
    idempotent: true,
    input: z.object({ serverId, excluded: z.boolean() }),
    query: /* GraphQL */ `
      mutation McpSetCleanupExcluded($serverId: String!, $excluded: Boolean!) {
        setServerCleanupExcluded(serverId: $serverId, excluded: $excluded) {
          excludedServerIds
        }
      }
    `,
  }),
];
