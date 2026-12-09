"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { AlertTriangle, KeyRound, Users } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

interface TeamImpact {
  teamId: string;
  name: string;
  appCount: number;
  databaseCount: number;
  otherMemberCount: number;
}
interface Impact {
  userId: string;
  username: string;
  name: string;
  blockedReason: string | null;
  soloTeams: TeamImpact[];
  foundedTeams: TeamImpact[];
  keptTeams: { teamId: string; name: string }[];
  createdAppCount: number;
  ownedFolderCount: number;
  ownedProjectCount: number;
  ownedAppCount: number;
  tokenCount: number;
  vacatedTeams: string[];
}

const IMPACT_QUERY = /* GraphQL */ `
  query ($userId: ID!) {
    deleteUserImpact(userId: $userId) {
      userId
      username
      name
      blockedReason
      soloTeams {
        teamId
        name
        appCount
        databaseCount
        otherMemberCount
      }
      foundedTeams {
        teamId
        name
        appCount
        databaseCount
        otherMemberCount
      }
      keptTeams {
        teamId
        name
      }
      createdAppCount
      ownedFolderCount
      ownedProjectCount
      ownedAppCount
      tokenCount
      vacatedTeams
    }
  }
`;

export function DeleteUserDialog({
  userId,
  username,
  open,
  onOpenChange,
  onDeleted,
}: {
  userId: string;
  username: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDeleted?: () => void;
}) {
  const t = useTranslations("members.deleteUser");
  const format = useFormatter();
  const router = useRouter();
  const [impact, setImpact] = React.useState<Impact | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [deleteCreatedApps, setDeleteCreatedApps] = React.useState(false);
  const [deleteOwnedWorkspaces, setDeleteOwnedWorkspaces] =
    React.useState(false);
  const [deleteFoundedTeams, setDeleteFoundedTeams] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    gqlAction<{ deleteUserImpact: Impact }, Impact>(
      IMPACT_QUERY,
      { userId },
      (d) => d.deleteUserImpact,
    ).then((res) => {
      if (cancelled) return;
      if (res.ok && res.data) setImpact(res.data);
      else if (!res.ok) setFailed(res.error);
    });
    return () => {
      cancelled = true;
    };
  }, [open, userId]);

  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setDeleteCreatedApps(false);
      setDeleteOwnedWorkspaces(false);
      setDeleteFoundedTeams(false);
    }
    onOpenChange(v);
  };

  const blocked = impact?.blockedReason ?? null;
  const loading = !impact && !failed;
  const soloApps = sum(impact?.soloTeams ?? [], (t) => t.appCount);
  const soloDatabases = sum(impact?.soloTeams ?? [], (t) => t.databaseCount);
  const founded = impact?.foundedTeams ?? [];
  const foundedPeople = sum(founded, (t) => t.otherMemberCount);
  const contentsLabel = (apps: number, databases: number) =>
    format.list(
      [
        apps > 0 ? t("apps", { count: apps }) : null,
        databases > 0 ? t("databases", { count: databases }) : null,
      ].filter((p): p is string => p != null),
      { type: "conjunction" },
    );
  const ownedLabel = (i: Impact) =>
    format.list(
      [
        i.ownedFolderCount > 0
          ? t("folders", { count: i.ownedFolderCount })
          : null,
        i.ownedProjectCount > 0
          ? t("projects", { count: i.ownedProjectCount })
          : null,
      ].filter((p): p is string => p != null),
      { type: "conjunction" },
    );
  const foundedContents = contentsLabel(
    sum(founded, (t) => t.appCount),
    sum(founded, (t) => t.databaseCount),
  );
  const highlight = (c: React.ReactNode) => (
    <span className="font-medium text-foreground">{c}</span>
  );

  return (
    <ConfirmAction
      open={open}
      onOpenChange={handleOpenChange}
      title={t("title")}
      description={
        blocked
          ? blocked
          : t.rich("description", {
              username,
              strong: (c) => <strong>{c}</strong>,
            })
      }
      consequence={blocked ? undefined : t("consequence")}
      confirmLabel={t("confirm")}
      confirmText={username}
      confirmDisabled={loading || failed !== null || blocked !== null}
      extra={
        <div className="grid max-h-[45vh] gap-3 overflow-y-auto text-sm">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-6 text-muted-foreground">
              <Spinner className="size-4" />
              {t("checking")}
            </div>
          )}
          {failed && (
            <p className="rounded-xl border border-destructive/40 bg-destructive-wash p-3 text-xs text-destructive">
              {failed}
            </p>
          )}
          {impact && !blocked && (
            <>
              {impact.soloTeams.length > 0 && (
                <div className="rounded-xl border border-destructive/40 bg-destructive-wash p-3">
                  <p className="flex items-center gap-1.5 font-medium text-destructive">
                    <AlertTriangle className="size-4 shrink-0" />
                    {t("soloTitle", { count: impact.soloTeams.length })}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("soloUnreachable", { count: impact.soloTeams.length })}{" "}
                    {soloApps + soloDatabases === 0
                      ? t("soloEmpty", { count: impact.soloTeams.length })
                      : t.rich("soloContents", {
                          contents: contentsLabel(soloApps, soloDatabases),
                          strong: highlight,
                        })}
                  </p>
                  <ul className="mt-2 space-y-1">
                    {impact.soloTeams.map((team) => (
                      <li
                        key={team.teamId}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="truncate font-medium">
                          {team.name}
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {contentsLabel(team.appCount, team.databaseCount) ||
                            t("empty")}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {impact.createdAppCount > 0 && (
                <Option
                  checked={deleteCreatedApps}
                  onChange={setDeleteCreatedApps}
                  title={t("createdApps", { count: impact.createdAppCount })}
                  detail={t("createdAppsDetail")}
                />
              )}
              {impact.ownedFolderCount + impact.ownedProjectCount > 0 && (
                <Option
                  checked={deleteOwnedWorkspaces}
                  onChange={setDeleteOwnedWorkspaces}
                  title={t("owned", { owned: ownedLabel(impact) })}
                  detail={
                    impact.ownedAppCount > 0
                      ? t("ownedApps", { count: impact.ownedAppCount })
                      : t("ownedEmpty", {
                          count:
                            impact.ownedFolderCount + impact.ownedProjectCount,
                        })
                  }
                />
              )}
              {impact.foundedTeams.length > 0 && (
                <Option
                  tone="destructive"
                  checked={deleteFoundedTeams}
                  onChange={setDeleteFoundedTeams}
                  title={t("founded", { count: impact.foundedTeams.length })}
                  detail={
                    foundedContents
                      ? t("foundedDetailContents", {
                          people: foundedPeople,
                          contents: foundedContents,
                        })
                      : t("foundedDetail", { people: foundedPeople })
                  }
                >
                  <ul className="mt-2 space-y-1">
                    {impact.foundedTeams.map((team) => (
                      <li
                        key={team.teamId}
                        className="flex items-center justify-between gap-2 text-xs text-muted-foreground"
                      >
                        <span className="truncate">{team.name}</span>
                        <span className="shrink-0">
                          {t("otherMembers", { count: team.otherMemberCount })}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Option>
              )}

              <div className="rounded-xl border border-border p-3 text-xs text-muted-foreground">
                <p className="mb-1.5 font-medium text-foreground">
                  {t("always")}
                </p>
                <ul className="space-y-1">
                  <li className="flex items-start gap-1.5">
                    <Users className="mt-0.5 size-3 shrink-0" />
                    {t("memberships", {
                      count:
                        impact.keptTeams.length +
                        impact.foundedTeams.length +
                        impact.soloTeams.length,
                    })}
                  </li>
                  {impact.tokenCount > 0 && (
                    <li className="flex items-start gap-1.5">
                      <KeyRound className="mt-0.5 size-3 shrink-0" />
                      {t("tokens", { count: impact.tokenCount })}
                    </li>
                  )}
                </ul>
                <p className="mt-2">{t("history")}</p>
                {impact.vacatedTeams.length > 0 && (
                  <p className="mt-2">
                    {t.rich("vacated", {
                      teams: impact.vacatedTeams.join(", "),
                      strong: highlight,
                    })}
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      }
      onConfirm={async () => {
        const res = await gqlAction<
          {
            deleteUser: {
              username: string;
              teamsDeleted: number;
              appsDeleted: number;
              databasesDeleted: number;
            };
          },
          {
            username: string;
            teamsDeleted: number;
            appsDeleted: number;
            databasesDeleted: number;
          }
        >(
          /* GraphQL */ `
            mutation ($input: DeleteUserInput!) {
              deleteUser(input: $input) {
                username
                teamsDeleted
                appsDeleted
                databasesDeleted
              }
            }
          `,
          {
            input: {
              userId,
              deleteCreatedApps,
              deleteOwnedWorkspaces,
              deleteFoundedTeams,
            },
          },
          (d) => d.deleteUser,
        );
        if (res.ok && res.data) {
          const removed = [
            [res.data.teamsDeleted, "teams"] as const,
            [res.data.appsDeleted, "apps"] as const,
            [res.data.databasesDeleted, "databases"] as const,
          ]
            .filter(([n]) => n > 0)
            .map(([n, noun]) => t(noun, { count: n }));
          toast.success(
            removed.length
              ? t("deletedWith", {
                  username: res.data.username,
                  removed: removed.join(", "),
                })
              : t("deleted", { username: res.data.username }),
          );
          router.refresh();
          onDeleted?.();
        }
        return res;
      }}
    />
  );
}

function Option({
  checked,
  onChange,
  title,
  detail,
  tone = "default",
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  title: string;
  detail: string;
  tone?: "default" | "destructive";
  children?: React.ReactNode;
}) {
  const danger = tone === "destructive" && checked;
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors",
        danger ? "border-destructive/40 bg-destructive-wash" : "border-border",
      )}
    >
      <Checkbox
        checked={checked}
        onCheckedChange={(v) => onChange(v === true)}
        className="mt-0.5"
      />
      <span className="min-w-0">
        <span className={cn("block font-medium", danger && "text-destructive")}>
          {title}
        </span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {detail}
        </span>
        {children}
      </span>
    </label>
  );
}

function sum<T>(rows: T[], pick: (row: T) => number): number {
  return rows.reduce((n, r) => n + pick(r), 0);
}
