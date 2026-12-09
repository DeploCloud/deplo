"use client";

import * as React from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Pencil, Unplug } from "lucide-react";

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
import { Spinner } from "@/components/ui/spinner";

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
  const t = useTranslations("domains.dns");
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);
  // A team you no longer manage domains in still shows, so it can be taken off.
  const choices = [
    ...teams,
    ...provider.teams.filter((team) => !teams.some((c) => c.id === team.id)),
  ];

  return (
    <li className="flex flex-wrap items-center gap-3 p-4">
      <ProviderMark provider={provider.provider} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-mono text-sm">{provider.zoneName}</p>
        <p className="mt-1 truncate text-xs text-muted-foreground">
          {DNS_PROVIDER_META[provider.provider].label} ·{" "}
          {provider.teams.map((team) => team.name).join(", ") || t("noTeam")}
        </p>
      </div>
      <Badge variant="muted">
        {provider.shared ? t("anyone") : t("onlyYou")}
      </Badge>
      <RowActions
        title={provider.zoneName}
        actions={[
          { label: t("edit"), icon: Pencil, onSelect: () => setEditing(true) },
          {
            label: t("disconnect"),
            icon: Unplug,
            destructive: true,
            onSelect: () => setRemoving(true),
          },
        ]}
      >
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            {t("edit")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setRemoving(true)}>
            {t("disconnect")}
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
        title={t("disconnectTitle", { zone: provider.zoneName })}
        description={
          <>
            {t("disconnectDescription")}{" "}
            <DocsLink topic="domains.automaticDnsDeletes" />
          </>
        }
        consequence={t("disconnectConsequence")}
        confirmLabel={t("disconnect")}
        successMessage={t("disconnected", { zone: provider.zoneName })}
        onConfirm={async () => {
          const res = await gqlAction<
            { removeDnsProvider: string | null },
            string | null
          >(
            /* GraphQL */ `
              mutation RemoveDnsProvider($id: ID!) {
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
  const t = useTranslations("domains.dns");
  const tCommon = useTranslations("common");
  const [selected, setSelected] = React.useState(() =>
    provider.teams.map((team) => team.id),
  );
  const [shared, setShared] = React.useState(provider.shared);
  const [token, setToken] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSelected(provider.teams.map((team) => team.id));
      setShared(provider.shared);
      setToken("");
    }
  }

  async function save() {
    setPending(true);
    const res = await gqlAction(
      /* GraphQL */ `
        mutation UpdateDnsProvider(
          $id: ID!
          $teamIds: [ID!]!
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
    toast.success(t("saved"));
    onOpenChange(false);
    onSaved();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("editTitle", { zone: provider.zoneName })}
          </DialogTitle>
          <DialogDescription>
            {t("editDescription")}{" "}
            <DocsLink topic="domains.automaticDnsAccess" />
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <FieldLabel
            htmlFor={`dns-edit-token-${provider.id}`}
            info={t("editTokenInfo")}
            docs="domains.automaticDnsConnect"
          >
            {t("token")}
          </FieldLabel>
          <Input
            id={`dns-edit-token-${provider.id}`}
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={t("keepToken")}
            autoComplete="off"
          />
        </div>
        <div className="space-y-3">
          <p className="text-sm font-medium">{t("whoCanUse")}</p>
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
            {tCommon("cancel")}
          </Button>
          <Button onClick={save} disabled={pending || selected.length === 0}>
            {pending && <Spinner className="size-4" />}
            {tCommon("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
