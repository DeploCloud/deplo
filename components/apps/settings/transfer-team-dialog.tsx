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
  homeLabel: string | null;
  sharedVarCount: number;
  backupCount: number;
  githubConnected: boolean;
  gitConnectionLabel: string | null;
  cronCount: number;
  databases: TransferDatabase[];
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
  const td = useTranslations("databases.transfer");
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
  const selectId = React.useId();

  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setInfo(null);
      setFailed(false);
      setTeamId("");
      setChoices({});
      setTyped({});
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
  ];

  return (
    <ConfirmAction
      trigger={trigger}
      open={open}
      onOpenChange={handleOpenChange}
      title={t("title", { name: appName })}
      description={t.rich("description", {
        strong: (chunks) => <strong>{chunks}</strong>,
      })}
      consequence={cost.join(" ")}
      confirmLabel={t("confirm")}
      confirmText={appName}
      confirmDisabled={
        !target || blocked || going.some((d) => typed[d.id] !== d.name)
      }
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

          {target &&
            !blocked &&
            databases.map((d) => (
              <DatabaseToo
                key={d.id}
                database={d}
                refusal={refusal(d)}
                checked={going.includes(d)}
                onCheckedChange={(v) =>
                  setChoices((c) => ({ ...c, [d.id]: v }))
                }
                typed={typed[d.id] ?? ""}
                onTyped={(v) => setTyped((c) => ({ ...c, [d.id]: v }))}
              />
            ))}

          {info && target && (
            <ul className="grid gap-1.5 rounded-xl border border-border p-3 text-xs text-balance text-muted-foreground">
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
                  {backupCount > 0 && (
                    <li>{t("backups", { count: backupCount })}</li>
                  )}
                  {cronCount > 0 && <li>{t("crons", { count: cronCount })}</li>}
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
            mutation ($appId: ID!, $teamId: ID!, $databaseIds: [ID!]) {
              transferAppToTeam(
                id: $appId
                teamId: $teamId
                databaseIds: $databaseIds
              )
            }
          `,
          { appId, teamId, databaseIds: going.map((d) => d.id) },
        );
        if (res.ok) router.push("/");
        return res;
      }}
    />
  );
}

// A database the app uses: it goes along or stays, and going takes its own typed confirmation.
function DatabaseToo({
  database,
  refusal,
  checked,
  onCheckedChange,
  typed,
  onTyped,
}: {
  database: TransferDatabase;
  refusal: string | null;
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  typed: string;
  onTyped: (v: string) => void;
}) {
  const t = useTranslations("appSettings.transfer");
  const f = useFormats();
  const id = React.useId();
  return (
    <div className="divide-y divide-border rounded-xl border border-border">
      <div className="flex items-center gap-3 p-3">
        <DatabaseLogo type={database.type} logo={database.logo} size={28} />
        <div className="min-w-0 flex-1">
          <Label htmlFor={id} className="block leading-snug break-words">
            {t("databaseToo", { name: database.name })}
          </Label>
          <p className="mt-1 text-xs text-balance text-muted-foreground">
            {refusal ??
              (database.alsoUsedBy.length > 0
                ? t("databaseShared", {
                    apps: f.list(database.alsoUsedBy),
                    count: database.alsoUsedBy.length,
                  })
                : t("databaseOnlyThis"))}
          </p>
        </div>
        <Switch
          id={id}
          checked={checked}
          onCheckedChange={onCheckedChange}
          disabled={refusal !== null}
        />
      </div>
      {checked && (
        <div className="p-3">
          <TypeToConfirm
            text={database.name}
            value={typed}
            onChange={onTyped}
          />
        </div>
      )}
    </div>
  );
}
