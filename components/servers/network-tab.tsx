"use client";

import * as React from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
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
import { ConfirmAction } from "@/components/shared/confirm-action";
import type { TeamOption } from "@/components/servers/server-team-access";
import { gqlAction } from "@/lib/graphql-client";
import type { ActionResult } from "@/lib/result";
import { useFormats } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";

type Kind = "shared" | "dedicated" | "egress";
type PoolAddress = {
  address: string;
  kind: Kind | null;
  onServer: boolean;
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

const NONE = "none";

export function NetworkTab({
  serverId,
  teams,
}: {
  serverId: string;
  teams: TeamOption[];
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
          address kind onServer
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
        addresses: res.data.serverAddressPool,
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
                      ? t("free")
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
                    {(["shared", "dedicated", "egress", NONE] as const).map(
                      (k) => (
                        <SelectItem key={k} value={k}>
                          {t(`kind.${k}`)}
                        </SelectItem>
                      ),
                    )}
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
