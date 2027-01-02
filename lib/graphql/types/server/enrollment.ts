import { builder } from "../../builder";
import { AgentUpdateRef, ServerRef } from "./server-ref";
import { retryServerAgentUpdate } from "@/lib/data/servers/agent-maintenance";
import { addServer, reissueBootstrap } from "@/lib/data/servers/enrollment";
import {
  removeServer,
  uninstallServerAgent,
  type ServerRemoval,
  type ServerUninstall,
} from "@/lib/data/servers/removal";
import type { Server } from "@/lib/types/server";
import { localizeErrorText } from "@/lib/i18n/error-match";
import { currentLocale } from "@/lib/i18n/request-locale";

interface AddServerPayload {
  server: Server;
  installCommand: string;
}

const AddServerPayloadRef = builder
  .objectRef<AddServerPayload>("AddServerPayload")
  .implement({
    description:
      "A newly registered server + its one-time agent install command.",
    fields: (t) => ({
      server: t.field({ type: ServerRef, resolve: (p) => p.server }),
      installCommand: t.exposeString("installCommand", {
        extensions: { credential: true },
        description:
          "Paste-on-the-server command to provision the server agent. Shown once; embeds a single-use token.",
      }),
    }),
  });

const ServerRemovalRef = builder
  .objectRef<ServerRemoval>("ServerRemoval")
  .implement({
    description:
      "The result of removing a server. Removal revokes the server agent's trust and forgets the row - it does NOT uninstall anything on the host, so the uninstall command is always returned.",
    fields: (t) => ({
      uninstallCommand: t.exposeString("uninstallCommand", {
        description:
          "Paste-on-the-server command that removes the server agent, Traefik and the Deplo network from the host. Deplo cannot do this remotely: revoking trust is precisely what ends its right to command that server agent.",
      }),
      warning: t.exposeString("warning", {
        nullable: true,
        description:
          "A non-blocking hazard the operator must know about (e.g. an App was mid-move off this host, so its data volumes are now stranded there), or null.",
      }),
    }),
  });

const ServerUninstallRef = builder
  .objectRef<ServerUninstall>("ServerUninstall")
  .implement({
    description:
      "The result of uninstalling the server agent from a MIGRATION SOURCE. Unlike ServerRemoval this one DOES touch the host - it is the only case where Deplo installed the server agent on a machine that is not part of the fleet, so taking it back off is Deplo's job and not the operator's.",
    fields: (t) => ({
      removed: t.exposeBoolean("removed", {
        description:
          "True when the host is clean AND the server row is gone. False leaves both in place - the server agent is still installed there, and pretending otherwise would strand a running agent nobody can see.",
      }),
      uninstallCommand: t.exposeString("uninstallCommand", {
        description:
          "The host-side command, returned in both cases: on success so the operator can verify, on failure because it is then the only way through.",
      }),
      error: t.string({
        nullable: true,
        description:
          "Why the uninstall did not happen, or null. Surface it verbatim.",
        resolve: (r) => r.error && localizeErrorText(currentLocale(), r.error),
      }),
      warning: t.exposeString("warning", {
        nullable: true,
        description:
          "A non-blocking hazard, same meaning as on ServerRemoval, or null.",
      }),
    }),
  });

const AddServerInputType = builder.inputType("AddServerInput", {
  description:
    "Register a remote server. Provisioned by a call-home bootstrap (no SSH-in): you run the returned install command on the box.",
  fields: (t) => ({
    name: t.string({ required: true }),
    host: t.string({
      required: false,
      description:
        "Only a migration source takes it: the other platform's machine. Deplo finds every other server's addresses itself, and refuses one given here.",
    }),
    allTeams: t.boolean({ required: false }),
    teamIds: t.idList({ required: false }),
    storageOnly: t.boolean({ required: false }),
    buildOnly: t.boolean({ required: false }),
    importOnly: t.boolean({ required: false }),
    acceptUnencrypted: t.boolean({
      required: false,
      description:
        "Required when this Deplo is on an http address: the admin accepts that the install command and its token travel unencrypted.",
    }),
    acceptSharedUserIds: t.boolean({
      required: false,
      description:
        "Beta: on a Deplo with Origin, staff accept a server that cannot keep its containers' users apart. Refused otherwise.",
    }),
  }),
});

builder.mutationFields((t) => ({
  addServer: t.field({
    type: AddServerPayloadRef,
    authScopes: { instanceAdmin: true },
    args: { input: t.arg({ type: AddServerInputType, required: true }) },
    resolve: (_r, { input }) =>
      addServer({
        name: input.name,
        host: input.host ?? undefined,
        allTeams: input.allTeams ?? undefined,
        teamIds: input.teamIds ?? undefined,
        storageOnly: input.storageOnly ?? undefined,
        buildOnly: input.buildOnly ?? undefined,
        importOnly: input.importOnly ?? undefined,
        acceptUnencrypted: input.acceptUnencrypted ?? undefined,
        acceptSharedUserIds: input.acceptSharedUserIds ?? undefined,
      }),
  }),
  uninstallServerAgent: t.field({
    type: ServerUninstallRef,
    authScopes: { instanceAdmin: true },
    description:
      'Take Deplo off a MIGRATION SOURCE: uninstall the server agent from the host (systemd unit, binary, state dir - never Docker), then forget the server. Only a server whose role is "import" - an ordinary server is removed with removeServer, which is trust revocation and leaves the host alone. `removed: false` means the host still has the server agent on it and the server row was KEPT; `uninstallCommand` is returned either way, because an unreachable or de-trusted host will always need the host-side path. A registration whose install command was never run has nothing to uninstall and is simply forgotten.',
    args: { id: t.arg.id({ required: true }) },
    resolve: (_r, { id }) => uninstallServerAgent(id),
  }),
  reissueServerBootstrap: t.field({
    type: AddServerPayloadRef,
    authScopes: { instanceAdmin: true },
    description:
      "Mint a fresh install command for a server still provisioning (the original token expired or was lost).",
    args: {
      id: t.arg.id({ required: true }),
      acceptUnencrypted: t.arg.boolean({
        required: false,
        description:
          "Required when this Deplo is on an http address and the server is another machine: the admin accepts that the install command and its token travel unencrypted.",
      }),
    },
    resolve: (_r, { id, acceptUnencrypted }) =>
      reissueBootstrap(id, {
        acceptUnencrypted: acceptUnencrypted ?? undefined,
      }),
  }),
  removeServer: t.field({
    type: ServerRemovalRef,
    authScopes: { instanceAdmin: true },
    description:
      "Remove a server: revoke its server agent's trust and forget the row. This does NOT uninstall anything on the host (the server agent, Traefik and the Deplo network keep running there), so the returned payload always carries the host-side uninstall command. Blocked while any App or database still lives on the server.",
    args: { id: t.arg.id({ required: true }) },
    resolve: (_r, { id }) => removeServer(id),
  }),
  retryServerAgentUpdate: t.field({
    type: AgentUpdateRef,
    authScopes: { instanceAdmin: true },
    description:
      "Try again, now, to update this server agent to the version this Deplo is pinned to. Only after Deplo's own attempt failed: it cancels the scheduled retry, keeps the 24-hour window running, and is refused while another attempt is in progress. Returns the attempt as it starts; poll `server(id).agentUpdate` for the outcome.",
    args: { id: t.arg.id({ required: true }) },
    resolve: (_r, { id }) => retryServerAgentUpdate(id),
  }),
}));
