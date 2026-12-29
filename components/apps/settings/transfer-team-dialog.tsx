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
import {
  ConfirmAction,
  TypeToConfirm,
} from "@/components/shared/confirm-action";
import { useTeamGoesText } from "@/components/apps/team-goes";
import { DatabaseLogo } from "@/components/storage/database-logo";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { gql, gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";
import type { DatabaseType } from "@/lib/types/database";

type TransferTarget = {
  id: string;
  name: string;
  avatarUrl: string | null;
  serverAvailable: boolean;
  githubFollows: boolean;
};

type TransferDatabase = {
  id: string;
  name: string;
  type: DatabaseType;
  logo: string | null;
  alsoUsedBy: string[];
  transfer: {
    serverName: string;
    backupCount: number;
    cronCount: number;
    targets: { id: string; serverAvailable: boolean; nameTaken: boolean }[];
  } | null;
};

type TransferInfo = {
  appName: string;
  serverName: string;
  sharedVarCount: number;
  backupCount: number;
  githubConnected: boolean;
  gitConnectionLabel: string | null;
  cronCount: number;
  databases: TransferDatabase[];
  dedicatedIps: string[];
  portsClose: boolean;
  peopleLosingAccess: number;
  tokensLosingAccess: number;
  running: boolean;
  deletesTeam: boolean;
  targets: TransferTarget[];
};

const INFO_QUERY = /* GraphQL */ `
  query ($appId: ID!) {
    appTransferInfo(appId: $appId) {
      appName
      serverName
      sharedVarCount
      backupCount
      githubConnected
      gitConnectionLabel
      cronCount
      databases {
        id
        name
        type
        logo
        alsoUsedBy
        transfer {
          serverName
          backupCount
          cronCount
          targets {
            id
            serverAvailable
            nameTaken
          }
        }
      }
      dedicatedIps
      portsClose
      peopleLosingAccess
      tokensLosingAccess
      running
      deletesTeam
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
  const td = useTranslations("databases.transfer");
  const teamGoesText = useTeamGoesText();
  const f = useFormats();
  const router = useRouter();
  const [internalOpen, setInternalOpen] = React.useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = setInternalOpen;
  const [info, setInfo] = React.useState<TransferInfo | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [teamId, setTeamId] = React.useState("");
  // Whether each database goes too, and the name typed to confirm it.
  const [choices, setChoices] = React.useState<Record<string, boolean>>({});
  const [typed, setTyped] = React.useState<Record<string, string>>({});
  const [confirming, setConfirming] = React.useState(false);
  const selectId = React.useId();
  const databasesId = React.useId();

  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setInfo(null);
      setFailed(false);
      setTeamId("");
      setChoices({});
      setTyped({});
      setConfirming(false);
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

  function refusal(d: TransferDatabase): string | null {
    const to = d.transfer?.targets.find((x) => x.id === teamId);
    if (!target || !d.transfer || !to) return t("databaseNotAllowed");
    if (!to.serverAvailable)
      return td("blocked", {
        team: target.name,
        server: d.transfer.serverName,
      });
    return to.nameTaken
      ? td("nameTaken", { team: target.name, name: d.name })
      : null;
  }
  const databases = info?.databases ?? [];
  const going =
    target && !blocked
      ? databases.filter(
          (d) => !refusal(d) && (choices[d.id] ?? d.alsoUsedBy.length === 0),
        )
      : [];
  const staying = databases.filter((d) => !going.includes(d));
  const backupCount = going.reduce(
    (n, d) => n + d.transfer!.backupCount,
    info?.backupCount ?? 0,
  );
  const cronCount = going.reduce(
    (n, d) => n + d.transfer!.cronCount,
    info?.cronCount ?? 0,
  );
  const cost = [
    staying.length > 0
      ? t("stopsReaching", {
          names: f.list(staying.map((d) => d.name)),
          count: staying.length,
        })
      : going.length > 0
        ? t("losesAccessTo", {
            names: f.list([appName, ...going.map((d) => d.name)]),
          })
        : t("losesAccess"),
    ...going
      .filter((d) => d.alsoUsedBy.length > 0)
      .map((d) =>
        t("othersStopReaching", {
          apps: f.list(d.alsoUsedBy),
          count: d.alsoUsedBy.length,
          name: d.name,
        }),
      ),
    ...(info?.deletesTeam ? [teamGoesText(false)] : []),
  ];

  const changes = !info
    ? []
    : [
        info.sharedVarCount > 0 &&
          t("sharedVars", { count: info.sharedVarCount }),
        backupCount > 0 && t("backups", { count: backupCount }),
        cronCount > 0 && t("crons", { count: cronCount }),
        (info.peopleLosingAccess > 0 || info.tokensLosingAccess > 0) &&
          t("losingAccess", {
            who: f.list(
              [
                info.peopleLosingAccess > 0 &&
                  t("people", { count: info.peopleLosingAccess }),
                info.tokensLosingAccess > 0 &&
                  t("tokens", { count: info.tokensLosingAccess }),
              ].filter((x): x is string => Boolean(x)),
            ),
          }),
        target &&
          (info.gitConnectionLabel ||
            (info.githubConnected && !target.githubFollows)) &&
          t("repositoryLost", { team: target.name }),
        info.dedicatedIps.length > 0 &&
          t("dedicatedIpFreed", {
            count: info.dedicatedIps.length,
            ips: f.list(info.dedicatedIps),
          }),
        target && info.portsClose && t("portsClose", { team: target.name }),
      ].filter((x): x is string => Boolean(x));

  return (
    <ConfirmAction
      trigger={trigger}
      open={open}
      onOpenChange={handleOpenChange}
      title={
        confirming && target
          ? t("titleTo", { name: appName, team: target.name })
          : t("title", { name: appName })
      }
      description={
        confirming ? (
          <>
            {info?.running && t("restarts")}{" "}
            {t.rich("handBack", {
              strong: (chunks) => <strong>{chunks}</strong>,
            })}
          </>
        ) : (
          t("description")
        )
      }
      consequence={confirming ? cost.join(" ") : undefined}
      confirmLabel={t("confirm")}
      confirmText={confirming ? appName : undefined}
      confirmDisabled={
        !target ||
        blocked ||
        (confirming && going.some((d) => typed[d.id] !== d.name))
      }
      onContinue={confirming ? undefined : () => setConfirming(true)}
      onBack={confirming ? () => setConfirming(false) : undefined}
      successMessage={t("success")}
      extra={
        confirming ? (
          <>
            {changes.length > 0 && (
              <ul className="grid gap-1.5 rounded-xl border border-border p-3 text-xs text-balance text-muted-foreground">
                {changes.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            )}
            {going.map((d) => (
              <TypeToConfirm
                key={d.id}
                text={d.name}
                value={typed[d.id] ?? ""}
                onChange={(v) => setTyped((c) => ({ ...c, [d.id]: v }))}
              />
            ))}
          </>
        ) : (
          <>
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
                {info && target && blocked && (
                  <p className="text-xs text-balance text-destructive">
                    {t("blocked", {
                      team: target.name,
                      server: info.serverName,
                    })}
                  </p>
                )}
              </div>
            )}

            {target && !blocked && databases.length > 0 && (
              <div className="space-y-2">
                <Label id={databasesId}>
                  {t("databasesToo", { count: databases.length })}
                </Label>
                <div
                  role="group"
                  aria-labelledby={databasesId}
                  className="divide-y divide-border rounded-xl border border-border"
                >
                  {databases.map((d) => (
                    <DatabaseToo
                      key={d.id}
                      database={d}
                      refusal={refusal(d)}
                      checked={going.includes(d)}
                      onCheckedChange={(v) =>
                        setChoices((c) => ({ ...c, [d.id]: v }))
                      }
                    />
                  ))}
                </div>
              </div>
            )}
          </>
        )
      }
      onConfirm={async () => {
        const res = await gqlAction(
          /* GraphQL */ `
            mutation (
              $appId: ID!
              $teamId: ID!
              $databaseIds: [ID!]
              $deleteEmptyTeam: Boolean
            ) {
              transferAppToTeam(
                id: $appId
                teamId: $teamId
                databaseIds: $databaseIds
                deleteEmptyTeam: $deleteEmptyTeam
              )
            }
          `,
          {
            appId,
            teamId,
            databaseIds: going.map((d) => d.id),
            deleteEmptyTeam: info?.deletesTeam ?? false,
          },
        );
        if (res.ok && info?.deletesTeam) {
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load: the URL and cached pages still name the deleted team
          window.location.assign("/");
        } else if (res.ok) router.push("/");
        return res;
      }}
    />
  );
}

function DatabaseToo({
  database,
  refusal,
  checked,
  onCheckedChange,
}: {
  database: TransferDatabase;
  refusal: string | null;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
}) {
  const t = useTranslations("appSettings.transfer");
  const f = useFormats();
  const id = React.useId();
  const note =
    refusal ??
    (database.alsoUsedBy.length > 0 &&
      t("databaseShared", {
        apps: f.list(database.alsoUsedBy),
        count: database.alsoUsedBy.length,
      }));
  return (
    <div className="flex items-center gap-3 p-3">
      <DatabaseLogo type={database.type} logo={database.logo} size={28} />
      <div className="min-w-0 flex-1">
        <Label htmlFor={id} className="block leading-snug break-words">
          {database.name}
        </Label>
        {note && (
          <p className="mt-0.5 text-xs text-balance text-muted-foreground">
            {note}
          </p>
        )}
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={refusal !== null}
      />
    </div>
  );
}
