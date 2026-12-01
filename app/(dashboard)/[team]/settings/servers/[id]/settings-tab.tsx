"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import {
  Clock,
  Gauge,
  Globe,
  Hammer,
  Loader2,
  RefreshCw,
  Tag,
  Users,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { BetaChip } from "@/components/shared/beta-chip";
import { UnsavedChangesGuard } from "@/components/apps/unsaved-changes-guard";
import {
  TeamChecklist,
  accessIsComplete,
  type TeamOption,
} from "@/components/servers/server-team-access";
import { TimezonePicker } from "@/components/servers/timezone-picker";
import {
  SERVER_ROLES,
  type ServerRole,
} from "@/components/servers/server-role-options";
import {
  concurrencyValue,
  rebaseDraft,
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
}: {
  server: ServerSummary;
  teams: TeamOption[];
  accessTeamIds: string[];
  reading: Reading | null;
  onReading: (reading: Reading) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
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
  const valid =
    draft.name.trim() !== "" &&
    concurrencyValue(draft.concurrency) !== null &&
    accessIsComplete({ allTeams: draft.allTeams, teamIds: draft.teamIds }) &&
    (draft.addressMode !== "manual" || draft.manualAddress.trim() !== "");

  const stuckOnStorage = server.role === "storage" && !server.dockerVersion;

  function write(change: SettingsChange) {
    const id = server.id;
    switch (change) {
      case "name":
        return gqlAction(
          `mutation RenameServer($id: String!, $name: String!) { renameServer(id: $id, name: $name) { id } }`,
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
          `mutation SetServerRole($id: String!, $role: String!) { setServerRole(id: $id, role: $role) { id } }`,
          { id, role: draft.role },
        );
      case "concurrency":
        return gqlAction(
          `mutation SetServerDeployConcurrency($id: String!, $concurrency: Int!) { setServerDeployConcurrency(id: $id, concurrency: $concurrency) { id } }`,
          { id, concurrency: concurrencyValue(draft.concurrency) },
        );
      case "buildFallback":
        return gqlAction(
          `mutation SetServerBuildFallback($id: String!, $buildFallback: Boolean) { setServerBuildFallback(id: $id, buildFallback: $buildFallback) { id } }`,
          { id, buildFallback: draft.buildFallback },
        );
      case "address":
        return draft.addressMode === "manual"
          ? gqlAction(
              `mutation SetServerPreferredAddress($id: String!, $address: String) { setServerPreferredAddress(id: $id, address: $address) }`,
              { id, address: draft.manualAddress.trim() },
            )
          : gqlAction(
              `mutation SetServerAddressFamily($id: String!, $family: AddressFamily) { setServerAddressFamily(id: $id, family: $family) }`,
              { id, family: draft.addressMode },
            );
      case "timezone":
        return gqlAction<{ setServerTimezone: HostInfo }>(
          `mutation SetServerTimezone($id: String!, $timezone: String!) { setServerTimezone(id: $id, timezone: $timezone) { ${HOST_INFO_FIELDS} } }`,
          { id, timezone: draft.timezone },
        ).then((res) => {
          if (res.ok && res.data)
            onReading({ info: res.data.setServerTimezone, readAt: Date.now() });
          return res;
        });
    }
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || changes.length === 0) return;
    startTransition(async () => {
      for (const change of changes) {
        const res = await write(change);
        if (!res.ok) {
          toast.error(res.error);
          router.refresh();
          return;
        }
      }
      toast.success(`${draft.name.trim()} saved`);
      router.refresh();
    });
  }

  return (
    <form onSubmit={save} className="space-y-6 pb-24">
      <Section title="General">
        <SettingItem
          icon={Tag}
          title="Name"
          htmlFor="server-name"
          info="Only the name shown in Deplo. The machine keeps its own."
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
          icon={Users}
          title="Who can deploy"
          docs="servers.teams"
          control={
            <SlidingButtonGroup aria-label="Who can deploy">
              {[
                { all: true, label: "All teams" },
                { all: false, label: "Specific teams" },
              ].map((o) => (
                <button
                  key={o.label}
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
          icon={Hammer}
          title="What this server is for"
          info="A server that only builds compiles for apps on your other servers, so those can stay small."
          docs="build.serversHowItWorks"
          control={
            <Select
              value={draft.role}
              onValueChange={(v) => set("role", v as ServerRole)}
              disabled={pending}
            >
              <SelectTrigger
                className="w-56"
                aria-label="What this server is for"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SERVER_ROLES.map((role) => (
                  <SelectItem
                    key={role.id}
                    value={role.id}
                    disabled={stuckOnStorage && role.id !== "storage"}
                  >
                    {role.title}
                    {role.beta && <BetaChip />}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        >
          <RoleWarnings
            server={server}
            role={draft.role}
            stuck={stuckOnStorage}
          />
        </SettingItem>
      </Section>

      <Section title="Deploys">
        <SettingItem
          icon={Gauge}
          title="Deploys at once"
          htmlFor="deploy-concurrency"
          info="Extra deploys wait in a queue. Other servers are not affected."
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
            icon={RefreshCw}
            title="Build for other servers"
            description="When their own build server is down"
            info="Only for apps whose server has the same kind of processor as this one."
            docs="build.serversHowItWorks"
            control={
              <Switch
                checked={draft.buildFallback}
                onCheckedChange={(on) => set("buildFallback", on)}
                disabled={pending}
                aria-label="Build for other servers"
              />
            }
          />
        )}
      </Section>

      <Section
        title={server.role === "everything" ? "Domains and time" : "Time"}
      >
        {server.role === "everything" && (
          <SettingItem
            icon={Globe}
            title="Free domains point at"
            info="Pick IPv6 when visitors reach this server over IPv6 only, or type the address when it sits behind a router."
            docs="servers.generatedAddresses"
            control={
              <Select
                value={draft.addressMode}
                onValueChange={(v) => set("addressMode", v as AddressMode)}
                disabled={pending}
              >
                <SelectTrigger
                  className="w-auto max-w-full min-w-72"
                  aria-label="Free domains point at"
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
                      Automatic {kind === "ipv4" ? "IPv4" : "IPv6"}
                      <span className="ml-2 font-mono text-muted-foreground">
                        {choices ? (choices[kind] ?? "not found") : "checking"}
                      </span>
                    </SelectItem>
                  ))}
                  <SelectItem value="manual">Manual</SelectItem>
                </SelectContent>
              </Select>
            }
          >
            {draft.addressMode === "manual" && (
              <Input
                value={draft.manualAddress}
                onChange={(e) => set("manualAddress", e.target.value)}
                placeholder="203.0.113.7 or 2001:db8::1"
                aria-label="IP address"
                disabled={pending}
                className="font-mono sm:ml-auto sm:w-72"
              />
            )}
            {changes.includes("address") && (
              <p className="text-sm text-muted-foreground">
                Every free *.deplo.site domain of its apps moves to the new
                address when you save.
              </p>
            )}
          </SettingItem>
        )}
        <SettingItem
          icon={Clock}
          title="Timezone"
          htmlFor="server-timezone"
          info="The zone this machine reports its own time in. Nothing in Deplo moves with it: backups and cleanup run on UTC."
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
                  Read from the server agent
                </span>
              )}
            </div>
          }
        />
      </Section>

      <RemoveServerRow server={server} />

      <SaveBar
        count={changes.length}
        pending={pending}
        valid={valid}
        onDiscard={() => setDraft(saved)}
      />
      <UnsavedChangesGuard when={changes.length > 0 && !pending} />
    </form>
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

function RoleWarnings({
  server,
  role,
  stuck,
}: {
  server: ServerSummary;
  role: ServerRole;
  stuck: boolean;
}) {
  const warning = stuck
    ? "This server was installed without Docker, so it can only hold backups. Re-run the install command on the host to change that."
    : role !== "everything" && server.role === "everything"
      ? "Apps and databases have to be moved off this server first."
      : role === "everything" && server.role === "build"
        ? "This server has no proxy, so its apps run but stay unreachable on their domains. Re-run the install command on the host to add one."
        : null;
  return warning ? <Badge variant="warning">{warning}</Badge> : null;
}

/** Floating like the selection bar, and only while something is unsaved. */
function SaveBar({
  count,
  pending,
  valid,
  onDiscard,
}: {
  count: number;
  pending: boolean;
  valid: boolean;
  onDiscard: () => void;
}) {
  if (count === 0 && !pending) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-center px-4 max-md:bottom-[calc(max(12px,env(safe-area-inset-bottom))+76px)]">
      <div
        role="toolbar"
        aria-label="Unsaved changes"
        className="pointer-events-auto flex items-center gap-1 rounded-full border border-border bg-popover py-1.5 pr-1.5 pl-4 shadow-lg"
      >
        <span
          className="text-sm font-medium whitespace-nowrap"
          aria-live="polite"
        >
          {count} unsaved change{count === 1 ? "" : "s"}
        </span>
        <span className="mx-1.5 h-5 w-px bg-border" />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onDiscard}
          disabled={pending}
        >
          Discard
        </Button>
        <Button
          type="submit"
          size="sm"
          className="rounded-full"
          disabled={pending || !valid}
        >
          {pending && <Loader2 className="size-4 animate-spin" />}
          {pending ? "Saving" : "Save"}
        </Button>
      </div>
    </div>
  );
}

function useAddressChoices(serverId: string, enabled: boolean) {
  const [choices, setChoices] = React.useState<Choices | null>(null);
  React.useEffect(() => {
    if (!enabled) return;
    let live = true;
    void gqlAction<{ server: { generatedAddresses: Choices } | null }>(
      /* GraphQL */ `
        query ServerGeneratedAddresses($id: String!) {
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
