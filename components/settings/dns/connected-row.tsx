"use client";

import * as React from "react";
import { toast } from "sonner";
import { Loader2, Pencil, Unplug } from "lucide-react";

import { useRouter } from "@/lib/nav";
import { gqlAction } from "@/lib/graphql-client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DocsLink } from "@/components/ui/docs-link";
import { FieldLabel } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { RowActions } from "@/components/shared/row-actions";
import { DNS_PROVIDER_META, ProviderMark } from "./provider-mark";
import { TeamAccess, type DnsTeam } from "./team-access";

export interface ConnectedDns {
  id: string;
  provider: "cloudflare";
  zoneName: string;
  shared: boolean;
  teams: DnsTeam[];
}

export function ConnectedRow({
  provider,
  teams,
}: {
  provider: ConnectedDns;
  teams: DnsTeam[];
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  // A team you no longer manage domains in still shows, so it can be taken off.
  const choices = [
    ...teams,
    ...provider.teams.filter((t) => !teams.some((c) => c.id === t.id)),
  ];

  return (
    <li className="flex flex-wrap items-center gap-3 p-4">
      <ProviderMark provider={provider.provider} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-mono text-sm">{provider.zoneName}</p>
        <p className="mt-1 truncate text-xs text-muted-foreground">
          {DNS_PROVIDER_META[provider.provider].label} ·{" "}
          {provider.teams.map((t) => t.name).join(", ") || "No team"}
        </p>
      </div>
      <Badge variant="muted">
        {provider.shared ? "Anyone in these teams" : "Only you"}
      </Badge>
      <RowActions
        title={provider.zoneName}
        actions={[
          { label: "Edit", icon: Pencil, onSelect: () => setEditing(true) },
          {
            label: "Disconnect",
            icon: Unplug,
            destructive: true,
            onSelect: () => setRemoving(true),
          },
        ]}
      >
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button variant="outline" size="sm" onClick={() => setRemoving(true)}>
            Disconnect
          </Button>
        </div>
      </RowActions>

      <EditAccessDialog
        open={editing}
        onOpenChange={setEditing}
        provider={provider}
        teams={choices}
        onSaved={() => router.refresh()}
      />
      <ConfirmAction
        open={removing}
        onOpenChange={setRemoving}
        title={`Disconnect ${provider.zoneName}?`}
        description={
          <>
            New domains under it no longer get their DNS created. Connect it
            again and its domains work again right away.{" "}
            <DocsLink topic="domains.automaticDnsDeletes" />
          </>
        }
        consequence="Domains served through its Cloudflare Tunnels stop answering until you connect it again. Their DNS records and tunnels stay in Cloudflare."
        confirmLabel="Disconnect"
        successMessage={`${provider.zoneName} disconnected`}
        onConfirm={async () => {
          const res = await gqlAction<
            { removeDnsProvider: string | null },
            string | null
          >(
            /* GraphQL */ `
              mutation RemoveDnsProvider($id: String!) {
                removeDnsProvider(id: $id)
              }
            `,
            { id: provider.id },
            (d) => d.removeDnsProvider,
          );
          if (res.ok && res.data) toast.warning(res.data);
          router.refresh();
          return res;
        }}
      />
    </li>
  );
}

function EditAccessDialog({
  open,
  onOpenChange,
  provider,
  teams,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: ConnectedDns;
  teams: DnsTeam[];
  onSaved: () => void;
}) {
  const [selected, setSelected] = React.useState(() =>
    provider.teams.map((t) => t.id),
  );
  const [shared, setShared] = React.useState(provider.shared);
  const [token, setToken] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSelected(provider.teams.map((t) => t.id));
      setShared(provider.shared);
      setToken("");
    }
  }

  async function save() {
    setPending(true);
    const res = await gqlAction(
      /* GraphQL */ `
        mutation UpdateDnsProvider(
          $id: String!
          $teamIds: [String!]!
          $shared: Boolean!
          $apiToken: String
        ) {
          updateDnsProvider(
            id: $id
            teamIds: $teamIds
            shared: $shared
            apiToken: $apiToken
          ) {
            id
          }
        }
      `,
      { id: provider.id, teamIds: selected, shared, apiToken: token || null },
    );
    setPending(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success("Saved");
    onOpenChange(false);
    onSaved();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit {provider.zoneName}</DialogTitle>
          <DialogDescription>
            Domains added in these teams get their DNS created for them.{" "}
            <DocsLink topic="domains.automaticDnsAccess" />
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <FieldLabel
            htmlFor={`dns-edit-token-${provider.id}`}
            info="A new token replaces the saved one. Leave it empty to keep the one Deplo has."
            docs="domains.automaticDnsConnect"
          >
            API token
          </FieldLabel>
          <Input
            id={`dns-edit-token-${provider.id}`}
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Keep the current token"
            autoComplete="off"
          />
        </div>
        <div className="space-y-3">
          <p className="text-sm font-medium">Who can use it</p>
          <TeamAccess
            idPrefix={`dns-edit-${provider.id}`}
            teams={teams}
            selected={selected}
            shared={shared}
            onSelected={setSelected}
            onShared={setShared}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending || selected.length === 0}>
            {pending && <Loader2 className="size-4 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
