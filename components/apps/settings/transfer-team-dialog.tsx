"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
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

type TransferTarget = {
  id: string;
  name: string;
  avatarUrl: string | null;
  serverAvailable: boolean;
  githubFollows: boolean;
};

type TransferInfo = {
  appName: string;
  serverName: string;
  homeLabel: string | null;
  sharedVarCount: number;
  backupCount: number;
  githubConnected: boolean;
  gitConnectionLabel: string | null;
  cronCount: number;
  databasesLost: string[];
  peopleLosingAccess: number;
  tokensLosingAccess: number;
  running: boolean;
  targets: TransferTarget[];
};

const INFO_QUERY = /* GraphQL */ `
  query ($appId: ID!) {
    appTransferInfo(appId: $appId) {
      appName
      serverName
      homeLabel
      sharedVarCount
      backupCount
      githubConnected
      gitConnectionLabel
      cronCount
      databasesLost
      peopleLosingAccess
      tokensLosingAccess
      running
      targets {
        id
        name
        avatarUrl
        serverAvailable
        githubFollows
      }
    }
  }
`;

export function TransferTeamDialog({
  trigger,
  open: controlledOpen,
  onOpenChange,
  appId,
  appName,
}: {
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
  appId: string;
  appName: string;
}) {
  const t = useTranslations("appSettings.transfer");
  const f = useFormats();
  const router = useRouter();
  const [internalOpen, setInternalOpen] = React.useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = setInternalOpen;
  const [info, setInfo] = React.useState<TransferInfo | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [teamId, setTeamId] = React.useState("");
  const selectId = React.useId();

  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setInfo(null);
      setFailed(false);
      setTeamId("");
    }
    setOpen(v);
    onOpenChange?.(v);
  };

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    gql<{ appTransferInfo: TransferInfo }>(INFO_QUERY, { appId })
      .then((d) => {
        if (cancelled) return;
        setInfo(d.appTransferInfo);
        if (d.appTransferInfo.targets.length === 1)
          setTeamId(d.appTransferInfo.targets[0].id);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, appId]);

  const target = info?.targets.find((x) => x.id === teamId) ?? null;
  const blocked = Boolean(target && !target.serverAvailable);
  const loading = open && !info && !failed;

  return (
    <ConfirmAction
      trigger={trigger}
      open={open}
      onOpenChange={handleOpenChange}
      title={t("title", { name: appName })}
      description={t.rich("description", {
        strong: (chunks) => <strong>{chunks}</strong>,
      })}
      consequence={
        info && info.databasesLost.length > 0
          ? t("stopsReaching", {
              names: f.list(info.databasesLost),
              count: info.databasesLost.length,
            })
          : t("losesAccess")
      }
      confirmLabel={t("confirm")}
      confirmText={appName}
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
                {t("destination")}
              </FieldLabel>
              <Select value={teamId} onValueChange={setTeamId}>
                <SelectTrigger id={selectId} className="w-full">
                  <SelectValue placeholder={t("pickTeam")} />
                </SelectTrigger>
                <SelectContent>
                  {info.targets.map((x) => (
                    <SelectItem key={x.id} value={x.id}>
                      <span className="flex items-center gap-2">
                        <TeamAvatar
                          name={x.name}
                          avatarUrl={x.avatarUrl}
                          size="sm"
                        />
                        {x.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {info && target && (
            <ul className="grid gap-1.5 rounded-xl border border-border p-3 text-xs text-muted-foreground">
              {blocked ? (
                <li className="text-destructive">
                  {t("blocked", {
                    team: target.name,
                    server: info.serverName,
                  })}
                </li>
              ) : (
                <>
                  {info.homeLabel && (
                    <li>
                      {t("leavesHome", {
                        home: info.homeLabel,
                        team: target.name,
                      })}
                    </li>
                  )}
                  {info.sharedVarCount > 0 && (
                    <li>{t("sharedVars", { count: info.sharedVarCount })}</li>
                  )}
                  {info.backupCount > 0 && (
                    <li>{t("backups", { count: info.backupCount })}</li>
                  )}
                  {info.cronCount > 0 && (
                    <li>{t("crons", { count: info.cronCount })}</li>
                  )}
                  {(info.peopleLosingAccess > 0 ||
                    info.tokensLosingAccess > 0) && (
                    <li>
                      {t("losingAccess", {
                        who: f.list(
                          [
                            info.peopleLosingAccess > 0 &&
                              t("people", { count: info.peopleLosingAccess }),
                            info.tokensLosingAccess > 0 &&
                              t("tokens", { count: info.tokensLosingAccess }),
                          ].filter((x): x is string => Boolean(x)),
                        ),
                      })}
                    </li>
                  )}
                  {info.githubConnected &&
                    (target.githubFollows ? (
                      <li>{t("githubFollows", { team: target.name })}</li>
                    ) : (
                      <li>{t("githubLost", { team: target.name })}</li>
                    ))}
                  {info.gitConnectionLabel && (
                    <li>
                      {t("gitConnectionLost", {
                        connection: info.gitConnectionLabel,
                        team: target.name,
                      })}
                    </li>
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
            mutation ($appId: ID!, $teamId: ID!) {
              transferAppToTeam(id: $appId, teamId: $teamId)
            }
          `,
          { appId, teamId },
        );
        if (res.ok) router.push("/");
        return res;
      }}
    />
  );
}
