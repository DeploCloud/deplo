"use client";

import * as React from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { RefreshCw } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SettingCard } from "@/components/settings/deplo-settings-panel/setting-item";
import { Collapse } from "@/components/shared/collapse";
import { ExpandChevron } from "@/components/motion/expand-chevron";
import { ConfirmAction } from "@/components/shared/confirm-action";
import type { TeamOption } from "@/components/servers/server-team-access";
import { gqlAction } from "@/lib/graphql-client";
import type { ActionResult } from "@/lib/result";
import { useFormats } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";

type Kind = "shared" | "dedicated";
type PoolAddress = {
  address: string;
  kind: Kind | null;
  onServer: boolean;
  usual: boolean;
  subnet: string | null;
  holder: {
    assignmentId: string;
    teamName: string | null;
    appName: string | null;
  } | null;
};
type Assignment = {
  id: string;
  address: string;
  teamName: string | null;
  appName: string | null;
  assignedAt: string;
  releasedAt: string | null;
};
type Pool = { addresses: PoolAddress[]; history: Assignment[] };
type Probe = {
  target: string;
  address: string;
  port: number;
  reachable: boolean;
  expected: boolean;
};
type Audit = { checkedAt: string | null; findings: number; probes: Probe[] };

const NONE = "none";

export function NetworkTab({
  serverId,
  teams,
  hosting = false,
}: {
  serverId: string;
  teams: TeamOption[];
  hosting?: boolean;
}) {
  const t = useTranslations("servers.network");
  const f = useFormats();
  const load = React.useCallback(async (): Promise<ActionResult<Pool>> => {
    const res = await gqlAction<{
      serverAddressPool: PoolAddress[];
      ipAssignmentHistory: Assignment[];
    }>(
      `query AddressPool($id: ID!) {
        serverAddressPool(serverId: $id) {
          address kind onServer usual subnet
          holder { assignmentId teamName appName }
        }
        ipAssignmentHistory(serverId: $id) {
          id address teamName appName assignedAt releasedAt
        }
      }`,
      { id: serverId },
    );
    if (!res.ok) return res;
    if (!res.data) return { ok: true };
    return {
      ok: true,
      data: {
        // What a subnet could still give is not a list to read.
        addresses: res.data.serverAddressPool.filter(
          (a) => !a.subnet || a.onServer || a.holder,
        ),
        history: res.data.ipAssignmentHistory,
      },
    };
  }, [serverId]);
  const { data, error, reload } = useLoad<Pool>(load);
  const [giving, setGiving] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  async function setKind(address: string, kind: string) {
    setBusy(true);
    const res = await gqlAction(
      `mutation SetPoolAddress($id: ID!, $address: String!, $kind: IpPoolKind) {
        setPoolAddress(serverId: $id, address: $address, kind: $kind)
      }`,
      { id: serverId, address, kind: kind === NONE ? null : kind },
    );
    setBusy(false);
    if (!res.ok) toast.error(res.error);
    await reload();
    return res.ok;
  }

  return (
    <div className="space-y-3">
      <SettingCard title={t("addressesTitle")}>
        <p className="p-4 text-sm text-balance text-muted-foreground sm:px-5">
          {t("addressesDescription")}
        </p>
        {!data ? (
          error ? (
            <LoadError error={error} retry={reload} />
          ) : (
            <div className="space-y-2 p-4 sm:px-5">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          )
        ) : data.addresses.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground sm:px-5">
            {t("noAddresses")}
          </p>
        ) : (
          data.addresses.map((a) => (
            <div
              key={a.address}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:px-5"
            >
              <div className="min-w-0 flex-1">
                <div
                  className="font-mono text-sm break-all sm:truncate"
                  title={a.address}
                >
                  {a.address}
                </div>
                <div className="text-xs text-muted-foreground">
                  {a.holder
                    ? a.holder.appName
                      ? t("heldByApp", {
                          team: a.holder.teamName ?? "",
                          app: a.holder.appName,
                        })
                      : t("heldBy", { team: a.holder.teamName ?? "" })
                    : a.onServer
                      ? t(a.usual ? "freeUsual" : "free")
                      : t("notOnServer")}
                </div>
              </div>
              <div className="flex items-center gap-2 sm:gap-4">
                <Select
                  value={a.kind ?? NONE}
                  onValueChange={(v) => void setKind(a.address, v)}
                  disabled={busy || Boolean(a.holder)}
                >
                  <SelectTrigger
                    className="min-w-0 flex-1 sm:w-40 sm:flex-none"
                    aria-label={t("kindLabel")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(["shared", "dedicated", NONE] as const).map((k) => (
                      <SelectItem
                        key={k}
                        value={k}
                        disabled={k === "dedicated" && a.usual}
                      >
                        {t(`kind.${k}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div
                  className={cn(
                    "shrink-0 sm:w-44",
                    !a.holder && a.kind !== "dedicated" && "max-sm:hidden",
                  )}
                >
                  {a.holder ? (
                    <ConfirmAction
                      trigger={
                        <Button variant="outline" className="sm:w-full">
                          {t("takeBack")}
                        </Button>
                      }
                      title={t("takeBackTitle", { address: a.address })}
                      description={t("takeBackDescription", {
                        team: a.holder.teamName ?? "",
                        address: a.address,
                      })}
                      confirmLabel={t("takeBack")}
                      onConfirm={async () => {
                        const res = await gqlAction(
                          `mutation ReleaseAddress($id: ID!) { releaseAddress(id: $id) }`,
                          { id: a.holder!.assignmentId },
                        );
                        await reload();
                        return res;
                      }}
                    />
                  ) : (
                    a.kind === "dedicated" && (
                      <Button
                        variant="outline"
                        className="sm:w-full"
                        onClick={() => setGiving(a.address)}
                      >
                        {t("give")}
                      </Button>
                    )
                  )}
                </div>
              </div>
            </div>
          ))
        )}
        <form
          className="flex flex-wrap gap-2 p-4 sm:px-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await setKind(adding.trim(), "dedicated")) setAdding("");
          }}
        >
          <Input
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            placeholder="203.0.113.10"
            aria-label={t("addLabel")}
            className="min-w-0 flex-1 font-mono"
          />
          <Button
            type="submit"
            variant="outline"
            className="sm:w-44"
            disabled={busy || !adding.trim()}
          >
            {t("add")}
          </Button>
        </form>
      </SettingCard>

      <SettingCard title={t("historyTitle")}>
        {!data || data.history.length === 0 ? (
          <p className="p-4 text-sm text-balance text-muted-foreground sm:px-5">
            {data ? t("noHistory") : " "}
          </p>
        ) : (
          data.history.map((h) => (
            <div key={h.id} className="p-4 text-sm sm:px-5">
              <span className="font-mono">{h.address}</span>
              <span className="text-muted-foreground">
                {" - "}
                {h.appName
                  ? t("heldByApp", { team: h.teamName ?? "", app: h.appName })
                  : t("heldBy", { team: h.teamName ?? "" })}
              </span>
              <div className="text-xs text-muted-foreground">
                {h.releasedAt
                  ? t("heldFromTo", {
                      from: f.dateTime(h.assignedAt),
                      to: f.dateTime(h.releasedAt),
                    })
                  : t("heldSince", { from: f.dateTime(h.assignedAt) })}
              </div>
            </div>
          ))
        )}
      </SettingCard>

      {hosting && <HostCheck serverId={serverId} />}

      <GiveDialog
        serverId={serverId}
        address={giving}
        teams={teams}
        onClose={() => setGiving(null)}
        onDone={reload}
      />
    </div>
  );
}

function useLoad<T>(load: () => Promise<ActionResult<T>>) {
  const [data, setData] = React.useState<T | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const reload = React.useCallback(async () => {
    const res = await load();
    if (!res.ok) setError(res.error);
    else if (res.data) {
      setData(res.data);
      setError(null);
    }
  }, [load]);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);
  return { data, error, reload };
}

function GiveDialog({
  serverId,
  address,
  teams,
  onClose,
  onDone,
}: {
  serverId: string;
  address: string | null;
  teams: TeamOption[];
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const t = useTranslations("servers.network");
  const tc = useTranslations("common");
  const [teamId, setTeamId] = React.useState("");
  const [pending, setPending] = React.useState(false);

  async function give() {
    setPending(true);
    const res = await gqlAction(
      `mutation AssignAddress($id: ID!, $address: String!, $teamId: ID!) {
        assignAddress(serverId: $id, address: $address, teamId: $teamId)
      }`,
      { id: serverId, address, teamId },
    );
    setPending(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(t("given", { address: address ?? "" }));
    setTeamId("");
    onClose();
    await onDone();
  }

  return (
    <Dialog open={address !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("giveTitle", { address: address ?? "" })}
          </DialogTitle>
          <DialogDescription className="text-balance">
            {t("giveDescription")}
          </DialogDescription>
        </DialogHeader>
        <Select value={teamId} onValueChange={setTeamId}>
          <SelectTrigger aria-label={t("teamLabel")}>
            <SelectValue placeholder={t("teamLabel")} />
          </SelectTrigger>
          <SelectContent>
            {teams.map((team) => (
              <SelectItem key={team.id} value={team.id}>
                {team.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button onClick={() => void give()} disabled={pending || !teamId}>
            {t("give")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Hosting only: what a customer's container on this server reaches of the server itself. */
function HostCheck({ serverId }: { serverId: string }) {
  const t = useTranslations("servers.network");
  const f = useFormats();
  const load = React.useCallback(async (): Promise<ActionResult<Audit>> => {
    const res = await gqlAction<{ serverHostAudit: Audit }>(
      `query HostAudit($id: ID!) {
        serverHostAudit(serverId: $id) {
          checkedAt findings
          probes { target address port reachable expected }
        }
      }`,
      { id: serverId },
    );
    if (!res.ok) return res;
    if (!res.data) return { ok: true };
    return { ok: true, data: res.data.serverHostAudit };
  }, [serverId]);
  const { data, error, reload } = useLoad<Audit>(load);
  const [running, setRunning] = React.useState(false);
  const [showPassed, setShowPassed] = React.useState(false);
  const findings = data?.probes.filter(isFinding) ?? [];
  const passed = data?.probes.filter((p) => !isFinding(p)) ?? [];

  async function run() {
    setRunning(true);
    const res = await gqlAction(
      `mutation AuditHost($id: ID!) { auditServerHostReach(serverId: $id) { findings } }`,
      { id: serverId },
    );
    setRunning(false);
    if (!res.ok) toast.error(res.error);
    await reload();
  }

  return (
    <SettingCard
      title={t("checkTitle")}
      action={
        <Button
          size="sm"
          variant="outline"
          onClick={() => void run()}
          disabled={running}
        >
          {running ? (
            <Spinner className="size-4" />
          ) : (
            <RefreshCw className="size-4" />
          )}
          {t("checkAgain")}
        </Button>
      }
    >
      <p className="p-4 text-sm text-balance text-muted-foreground sm:px-5">
        {!data
          ? t("checkDescription")
          : !data.checkedAt
            ? t("notChecked")
            : data.findings > 0
              ? t("findings", {
                  count: data.findings,
                  when: f.timeAgo(data.checkedAt),
                })
              : t("noFindings", { when: f.timeAgo(data.checkedAt) })}
      </p>
      {error && !data && <LoadError error={error} retry={reload} />}
      {findings.map((p, i) => (
        <ProbeRow key={i} probe={p} />
      ))}
      {passed.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowPassed((o) => !o)}
            aria-expanded={showPassed}
            className="flex w-full cursor-pointer items-center justify-between gap-3 p-4 text-start text-sm text-muted-foreground hover:text-foreground sm:px-5"
          >
            {t("passed", { count: passed.length })}
            <ExpandChevron open={showPassed} down className="size-4 shrink-0" />
          </button>
          <Collapse
            open={showPassed}
            className="divide-y divide-border border-t border-border"
          >
            {passed.map((p, i) => (
              <ProbeRow key={i} probe={p} />
            ))}
          </Collapse>
        </div>
      )}
    </SettingCard>
  );
}

const isFinding = (p: Probe) => p.reachable && !p.expected;

function ProbeRow({ probe: p }: { probe: Probe }) {
  const t = useTranslations("servers.network");
  return (
    <div className="flex items-center justify-between gap-3 p-4 text-sm sm:px-5">
      <div className="min-w-0">
        <div className="truncate">{p.target}</div>
        <div className="truncate font-mono text-xs text-muted-foreground">
          {p.port ? `${p.address}:${p.port}` : p.address}
        </div>
      </div>
      <Badge
        variant={isFinding(p) ? "destructive" : "muted"}
        className="shrink-0"
      >
        {p.reachable ? t("reachable") : t("closed")}
      </Badge>
    </div>
  );
}

function LoadError({ error, retry }: { error: string; retry: () => void }) {
  const tc = useTranslations("common");
  return (
    <div className="flex items-center justify-between gap-3 p-4 text-sm sm:px-5">
      <span className="text-destructive">{error}</span>
      <Button size="sm" variant="outline" onClick={retry}>
        {tc("tryAgain")}
      </Button>
    </div>
  );
}
