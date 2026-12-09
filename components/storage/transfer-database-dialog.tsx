"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { TeamAvatar } from "@/components/shared/user-avatar";
import { FieldLabel } from "@/components/ui/info-tip";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gql, gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";

type Target = {
  id: string;
  name: string;
  avatarUrl: string | null;
  serverAvailable: boolean;
  nameTaken: boolean;
};

type Info = {
  databaseName: string;
  serverName: string;
  environmentName: string | null;
  backupCount: number;
  cronCount: number;
  usedBy: string[];
  running: boolean;
  targets: Target[];
};

const INFO_QUERY = /* GraphQL */ `
  query ($id: ID!) {
    databaseTransferInfo(id: $id) {
      databaseName
      serverName
      environmentName
      backupCount
      cronCount
      usedBy
      running
      targets {
        id
        name
        avatarUrl
        serverAvailable
        nameTaken
      }
    }
  }
`;

export function TransferDatabaseDialog({
  trigger,
  open: controlledOpen,
  onOpenChange,
  databaseId,
  databaseName,
  onTransferred,
}: {
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
  databaseId: string;
  databaseName: string;
  onTransferred: () => void;
}) {
  const t = useTranslations("databases.transfer");
  const ta = useTranslations("appSettings.transfer");
  const f = useFormats();
  const [internalOpen, setInternalOpen] = React.useState(false);
  const open = controlledOpen ?? internalOpen;
  const [info, setInfo] = React.useState<Info | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [teamId, setTeamId] = React.useState("");
  const selectId = React.useId();

  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setInfo(null);
      setFailed(false);
      setTeamId("");
    }
    setInternalOpen(v);
    onOpenChange?.(v);
  };

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    gql<{ databaseTransferInfo: Info }>(INFO_QUERY, { id: databaseId })
      .then((d) => {
        if (cancelled) return;
        setInfo(d.databaseTransferInfo);
        if (d.databaseTransferInfo.targets.length === 1)
          setTeamId(d.databaseTransferInfo.targets[0].id);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, databaseId]);

  const target = info?.targets.find((t) => t.id === teamId) ?? null;
  const blocked = Boolean(
    target && (!target.serverAvailable || target.nameTaken),
  );
  const loading = open && !info && !failed;
  const usedBy = info?.usedBy ?? [];

  return (
    <ConfirmAction
      trigger={trigger}
      open={open}
      onOpenChange={handleOpenChange}
      title={t("title", { name: databaseName })}
      description={t.rich("description", {
        strong: (c) => <strong>{c}</strong>,
      })}
      consequence={
        usedBy.length > 0
          ? t("stopsReaching", { names: f.list(usedBy) })
          : ta("losesAccess")
      }
      confirmLabel={t("confirm")}
      confirmText={databaseName}
      confirmDisabled={!target || blocked}
      successMessage={t("success")}
      extra={
        <div className="grid gap-3">
          {loading && (
            <div className="grid gap-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-9 w-full" />
            </div>
          )}

          {failed && (
            <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
          )}

          {info && info.targets.length === 0 && (
            <p className="rounded-xl border border-border p-3 text-sm text-muted-foreground">
              {t("noTargets")}
            </p>
          )}

          {info && info.targets.length > 0 && (
            <div className="space-y-2">
              <FieldLabel
                htmlFor={selectId}
                info={t("destinationInfo")}
                docs="team.transfers"
              >
                {ta("destination")}
              </FieldLabel>
              <Select value={teamId} onValueChange={setTeamId}>
                <SelectTrigger id={selectId} className="w-full">
                  <SelectValue placeholder={ta("pickTeam")} />
                </SelectTrigger>
                <SelectContent>
                  {info.targets.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      <span className="flex items-center gap-2">
                        <TeamAvatar
                          name={t.name}
                          avatarUrl={t.avatarUrl}
                          size="sm"
                        />
                        {t.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {info && target && (
            <ul className="grid gap-1.5 rounded-xl border border-border p-3 text-xs text-muted-foreground">
              {!target.serverAvailable ? (
                <li className="text-destructive">
                  {t("blocked", {
                    team: target.name,
                    server: info.serverName,
                  })}
                </li>
              ) : target.nameTaken ? (
                <li className="text-destructive">
                  {t("nameTaken", {
                    team: target.name,
                    name: info.databaseName,
                  })}
                </li>
              ) : (
                <>
                  {info.environmentName && (
                    <li>
                      {t("leaves", {
                        environment: info.environmentName,
                        team: target.name,
                      })}
                    </li>
                  )}
                  {info.backupCount > 0 && (
                    <li>{ta("backups", { count: info.backupCount })}</li>
                  )}
                  {info.cronCount > 0 && (
                    <li>{ta("crons", { count: info.cronCount })}</li>
                  )}
                  <li>
                    {info.running
                      ? t("restarts", {
                          team: target.name,
                          server: info.serverName,
                        })
                      : t("staysStopped", { server: info.serverName })}
                  </li>
                </>
              )}
            </ul>
          )}
        </div>
      }
      onConfirm={async () => {
        const res = await gqlAction(
          /* GraphQL */ `
            mutation ($id: ID!, $teamId: ID!) {
              transferDatabaseToTeam(id: $id, teamId: $teamId)
            }
          `,
          { id: databaseId, teamId },
        );
        if (res.ok) onTransferred();
        return res;
      }}
    />
  );
}
