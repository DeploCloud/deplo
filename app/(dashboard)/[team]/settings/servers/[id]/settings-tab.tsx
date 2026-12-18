"use client";

import * as React from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  Clock,
  Gauge,
  Globe,
  RefreshCw,
  Shapes,
  Tag,
  TriangleAlert,
  Users,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SlidingButtonGroup } from "@/components/ui/sliding-button-group";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import {
  useSaveBarSaving,
  useSaveBarSection,
} from "@/components/shared/save-bar/save-bar";
import {
  TeamChecklist,
  accessIsComplete,
  type TeamOption,
} from "@/components/servers/server-team-access";
import { TimezonePicker } from "@/components/servers/timezone-picker";
import {
  ServerRoleOptions,
  type ServerRole,
} from "@/components/servers/server-role-options";
import {
  concurrencyValue,
  rebaseDraft,
  roleWarning,
  settingsChanges,
  type AddressMode,
  type ServerSettings,
  type SettingsChange,
} from "@/components/servers/server-settings-changes";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { HOST_INFO_FIELDS, type HostInfo, type Reading } from "./host-info";
import { RemoveServerRow } from "./remove-server";
import type { ServerSummary } from "./server-detail-tabs";
import type { ServerWorkload } from "@/lib/data/servers/workloads";

type Choices = {
  ipv4: string | null;
  ipv6: string | null;
  inUse: string | null;
};

const kindOf = (address: string | null | undefined): AddressMode =>
  address?.includes(":") ? "ipv6" : "ipv4";

function savedSettings(
  server: ServerSummary,
  teamIds: string[],
  timezone: string,
): ServerSettings {
  return {
    name: server.name,
    allTeams: server.allTeams,
    teamIds: server.allTeams ? [] : teamIds,
    role: server.role,
    concurrency: String(server.deployConcurrency),
    buildFallback: server.buildFallback,
    addressMode: server.preferredAddress
      ? "manual"
      : (server.generatedAddressFamily ?? kindOf(server.generatedAddress)),
    manualAddress: server.preferredAddress ?? "",
    timezone,
  };
}

export function SettingsTab({
  server,
  teams,
  accessTeamIds,
  reading,
  onReading,
  workloads,
  onSeeWorkloads,
}: {
  server: ServerSummary;
  teams: TeamOption[];
  accessTeamIds: string[];
  reading: Reading | null;
  onReading: (reading: Reading) => void;
  workloads: ServerWorkload[];
  onSeeWorkloads: () => void;
}) {
  const t = useTranslations("servers");
  const pending = useSaveBarSaving();
  const saved = React.useMemo(
    () => savedSettings(server, accessTeamIds, reading?.info.timezone ?? ""),
    [server, accessTeamIds, reading],
  );
  const [draft, setDraft] = React.useState(saved);
  const [base, setBase] = React.useState(saved);
  if (base !== saved) {
    setBase(saved);
    setDraft(rebaseDraft(base, saved, draft));
  }
  const [now] = React.useState(() => Date.now());
  const choices = useAddressChoices(server.id, server.role === "everything");

  const set = <K extends keyof ServerSettings>(
    key: K,
    value: ServerSettings[K],
  ) => setDraft((d) => ({ ...d, [key]: value }));
  const changes = settingsChanges(saved, draft);

  const [askedRole, setAskedRole] = React.useState<ServerRole>(server.role);
  const [asking, setAsking] = React.useState(false);
  function pickRole(role: ServerRole) {
    if (role === draft.role) return;
    if (!roleWarning(server, role, workloads.length > 0))
      return set("role", role);
    setAskedRole(role);
    setAsking(true);
  }

  function write(change: SettingsChange) {
    const id = server.id;
    switch (change) {
      case "name":
        return gqlAction(
          `mutation RenameServer($id: ID!, $name: String!) { renameServer(id: $id, name: $name) { id } }`,
          { id, name: draft.name.trim() },
        );
      case "access":
        return gqlAction(
          `mutation SetServerTeams($input: SetServerTeamsInput!) { setServerTeams(input: $input) { id } }`,
          {
            input: {
              serverId: id,
              allTeams: draft.allTeams,
              teamIds: draft.allTeams ? [] : draft.teamIds,
            },
          },
        );
      case "role":
        return gqlAction(
          `mutation SetServerRole($id: ID!, $role: ServerRole!) { setServerRole(id: $id, role: $role) { id } }`,
          { id, role: draft.role },
        );
      case "concurrency":
        return gqlAction(
          `mutation SetServerDeployConcurrency($id: ID!, $concurrency: Int!) { setServerDeployConcurrency(id: $id, concurrency: $concurrency) { id } }`,
          { id, concurrency: concurrencyValue(draft.concurrency) },
        );
      case "buildFallback":
        return gqlAction(
          `mutation SetServerBuildFallback($id: ID!, $buildFallback: Boolean) { setServerBuildFallback(id: $id, buildFallback: $buildFallback) { id } }`,
          { id, buildFallback: draft.buildFallback },
        );
      case "address":
        return draft.addressMode === "manual"
          ? gqlAction(
              `mutation SetServerPreferredAddress($id: ID!, $address: String) { setServerPreferredAddress(id: $id, address: $address) }`,
              { id, address: draft.manualAddress.trim() },
            )
          : gqlAction(
              `mutation SetServerAddressFamily($id: ID!, $family: AddressFamily) { setServerAddressFamily(id: $id, family: $family) }`,
              { id, family: draft.addressMode },
            );
      case "timezone":
        return gqlAction<{ setServerTimezone: HostInfo }>(
          `mutation SetServerTimezone($id: ID!, $timezone: String!) { setServerTimezone(id: $id, timezone: $timezone) { ${HOST_INFO_FIELDS} } }`,
          { id, timezone: draft.timezone },
        ).then((res) => {
          if (res.ok && res.data)
            onReading({ info: res.data.setServerTimezone, readAt: Date.now() });
          return res;
        });
    }
  }

  const problem =
    draft.name.trim() === ""
      ? t("settings.problems.noName")
      : concurrencyValue(draft.concurrency) === null
        ? t("settings.problems.noConcurrency")
        : !accessIsComplete({
              allTeams: draft.allTeams,
              teamIds: draft.teamIds,
            })
          ? t("settings.problems.noTeam")
          : draft.addressMode === "manual" && draft.manualAddress.trim() === ""
            ? t("settings.problems.noAddress")
            : null;

  useSaveBarSection({
    dirty: changes.length > 0,
    problem,
    anchor: "server-settings",
    discard: () => setDraft(saved),
    save: async () => {
      for (const change of changes) {
        const res = await write(change);
        if (!res.ok) {
          toast.error(res.error);
          return false;
        }
      }
      return true;
    },
  });

  return (
    <div id="server-settings" className="space-y-6">
      <Section title={t("settings.sections.general")}>
        <SettingItem
          changed={changes.includes("name")}
          icon={Tag}
          title={t("settings.name.title")}
          htmlFor="server-name"
          info={t("settings.name.info")}
          control={
            <Input
              id="server-name"
              value={draft.name}
              onChange={(e) => set("name", e.target.value)}
              disabled={pending}
              className="w-56"
            />
          }
        />
        <SettingItem
          changed={changes.includes("access")}
          icon={Users}
          title={t("settings.access.title")}
          docs="servers.teams"
          control={
            <SlidingButtonGroup aria-label={t("settings.access.title")}>
              {[
                { all: true, label: t("teamAccess.allTeams") },
                { all: false, label: t("teamAccess.specificTeams") },
              ].map((o) => (
                <button
                  key={String(o.all)}
                  type="button"
                  aria-pressed={draft.allTeams === o.all}
                  disabled={pending}
                  onClick={() => set("allTeams", o.all)}
                  className={cn(
                    "rounded-xl px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50",
                    draft.allTeams === o.all
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {o.label}
                </button>
              ))}
            </SlidingButtonGroup>
          }
        >
          {!draft.allTeams && (
            <TeamChecklist
              teams={teams}
              value={draft.teamIds}
              onChange={(teamIds) => set("teamIds", teamIds)}
              disabled={pending}
            />
          )}
        </SettingItem>
        <SettingItem
          changed={changes.includes("role")}
          icon={Shapes}
          title={t("settings.role.title")}
          info={t("settings.role.info")}
          docs="build.serversHowItWorks"
        >
          <ServerRoleOptions
            value={draft.role}
            onChange={pickRole}
            disabled={() => pending}
          />
          <RoleWarningDialog
            server={server}
            role={askedRole}
            workloads={workloads}
            open={asking}
            onClose={() => setAsking(false)}
            onContinue={() => {
              set("role", askedRole);
              setAsking(false);
            }}
            onSeeWorkloads={() => {
              setAsking(false);
              onSeeWorkloads();
            }}
          />
        </SettingItem>
      </Section>

      <Section title={t("settings.sections.deploys")}>
        <SettingItem
          changed={changes.includes("concurrency")}
          icon={Gauge}
          title={t("settings.concurrency.title")}
          htmlFor="deploy-concurrency"
          info={t("settings.concurrency.info")}
          docs="deploy.queue"
          control={
            <Input
              id="deploy-concurrency"
              type="number"
              min={1}
              max={50}
              value={draft.concurrency}
              onChange={(e) => set("concurrency", e.target.value)}
              disabled={pending}
              className="w-20"
            />
          }
        />
        {server.role !== "storage" && (
          <SettingItem
            changed={changes.includes("buildFallback")}
            icon={RefreshCw}
            title={t("settings.buildFallback.title")}
            description={t("settings.buildFallback.description")}
            info={t("settings.buildFallback.info")}
            docs="build.serversHowItWorks"
            control={
              <Switch
                checked={draft.buildFallback}
                onCheckedChange={(on) => set("buildFallback", on)}
                disabled={pending}
                aria-label={t("settings.buildFallback.title")}
              />
            }
          />
        )}
      </Section>

      <Section
        title={
          server.role === "everything"
            ? t("settings.sections.domainsAndTime")
            : t("settings.sections.time")
        }
      >
        {server.role === "everything" && (
          <SettingItem
            changed={changes.includes("address")}
            icon={Globe}
            title={t("settings.address.title")}
            info={t("settings.address.info")}
            docs="servers.generatedAddresses"
            control={
              <Select
                value={draft.addressMode}
                onValueChange={(v) => set("addressMode", v as AddressMode)}
                disabled={pending}
              >
                <SelectTrigger
                  className="w-auto max-w-full min-w-72"
                  aria-label={t("settings.address.title")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(["ipv4", "ipv6"] as const).map((kind) => (
                    <SelectItem
                      key={kind}
                      value={kind}
                      disabled={!choices?.[kind]}
                    >
                      {t("settings.address.automatic", {
                        family: kind === "ipv4" ? "IPv4" : "IPv6",
                      })}
                      <span className="ml-2 font-mono text-muted-foreground">
                        {choices
                          ? (choices[kind] ?? t("settings.address.notFound"))
                          : t("settings.address.checking")}
                      </span>
                    </SelectItem>
                  ))}
                  <SelectItem value="manual">
                    {t("settings.address.manual")}
                  </SelectItem>
                </SelectContent>
              </Select>
            }
          >
            {draft.addressMode === "manual" && (
              <Input
                value={draft.manualAddress}
                onChange={(e) => set("manualAddress", e.target.value)}
                placeholder={t("settings.address.placeholder", {
                  v4: "203.0.113.7",
                  v6: "2001:db8::1",
                })}
                aria-label={t("settings.address.label")}
                disabled={pending}
                className="font-mono sm:ml-auto sm:w-72"
              />
            )}
            {changes.includes("address") && (
              <p className="text-sm text-muted-foreground">
                {t("settings.address.moves", { domain: "*.deplo.site" })}
              </p>
            )}
          </SettingItem>
        )}
        <SettingItem
          changed={changes.includes("timezone")}
          icon={Clock}
          title={t("settings.timezone.title")}
          htmlFor="server-timezone"
          info={t("settings.timezone.info")}
          docs="servers.advanced"
          control={
            <div className="w-72">
              {reading ? (
                <TimezonePicker
                  id="server-timezone"
                  value={draft.timezone || saved.timezone}
                  onChange={(zone) => set("timezone", zone)}
                  disabled={pending}
                  now={now}
                />
              ) : (
                <span className="text-sm text-muted-foreground">
                  {t("settings.timezone.fromAgent")}
                </span>
              )}
            </div>
          }
        />
      </Section>

      <RemoveServerRow server={server} />
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold">{title}</h2>
      <Card className="divide-y divide-border">{children}</Card>
    </section>
  );
}

function RoleWarningDialog({
  server,
  role,
  workloads,
  open,
  onClose,
  onContinue,
  onSeeWorkloads,
}: {
  server: ServerSummary;
  role: ServerRole;
  workloads: ServerWorkload[];
  open: boolean;
  onClose: () => void;
  onContinue: () => void;
  onSeeWorkloads: () => void;
}) {
  const t = useTranslations("servers");
  const tc = useTranslations("common");
  const warning = roleWarning(server, role, workloads.length > 0);
  const apps = workloads.filter((w) => w.kind === "app").length;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-balance">
            <TriangleAlert className="size-4 shrink-0 text-warning" />
            {warning === "noProxy"
              ? t("settings.role.confirmTitle")
              : t("settings.role.stuckTitle")}
          </DialogTitle>
          <DialogDescription className="text-balance">
            {warning === "inUse"
              ? t("settings.warnings.inUse", {
                  apps,
                  databases: workloads.length - apps,
                })
              : warning && t(`settings.warnings.${warning}`)}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          {warning === "noProxy" ? (
            <>
              <Button variant="outline" onClick={onClose}>
                {tc("cancel")}
              </Button>
              <Button onClick={onContinue}>{t("settings.role.confirm")}</Button>
            </>
          ) : warning === "inUse" ? (
            <>
              <Button variant="outline" onClick={onClose}>
                {tc("close")}
              </Button>
              <Button onClick={onSeeWorkloads}>{t("overview.seeAll")}</Button>
            </>
          ) : (
            <Button onClick={onClose}>{tc("close")}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function useAddressChoices(serverId: string, enabled: boolean) {
  const [choices, setChoices] = React.useState<Choices | null>(null);
  React.useEffect(() => {
    if (!enabled) return;
    let live = true;
    void gqlAction<{ server: { generatedAddresses: Choices } | null }>(
      /* GraphQL */ `
        query ServerGeneratedAddresses($id: ID!) {
          server(id: $id) {
            generatedAddresses {
              ipv4
              ipv6
              inUse
            }
          }
        }
      `,
      { id: serverId },
    ).then((res) => {
      if (live && res.ok && res.data?.server)
        setChoices(res.data.server.generatedAddresses);
    });
    return () => {
      live = false;
    };
  }, [serverId, enabled]);
  return choices;
}
