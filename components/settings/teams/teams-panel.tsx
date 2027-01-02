"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  AppWindow,
  Gauge,
  Mail,
  MoreHorizontal,
  SlidersHorizontal,
} from "lucide-react";
import { useRouter } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";
import { ALL_CAPABILITIES } from "@/lib/types/identity";
import type { InstanceTeamDTO } from "@/lib/data/team-lifecycle/list";
import { PageHeader } from "@/components/shared/page-header";
import { useHasOrigin } from "@/components/teams/team-plan";
import { TeamAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CeilingDialog } from "./ceiling-dialog";
import { QuotaDialog, useQuotaWords } from "./quota-dialog";
import { GraceDaysCard } from "./grace-days-card";
import { StatusBadge, useLifecycleActions } from "./lifecycle-actions";
import { TeamAppsDialog } from "./team-apps-dialog";

export function TeamsPanel({
  teams,
  graceDays,
  hasOrigin,
}: {
  teams: InstanceTeamDTO[];
  graceDays: number;
  hasOrigin: boolean;
}) {
  const t = useTranslations("teams.lifecycle.admin");
  return (
    <div className="space-y-6">
      <TeamsHeader count={teams.length} />
      <div className="overflow-x-auto rounded-xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("columns.team")}</TableHead>
              <TableHead>{t("columns.members")}</TableHead>
              <TableHead>{t("columns.apps")}</TableHead>
              <TableHead>{t("columns.status")}</TableHead>
              <TableHead>{t("columns.permissions")}</TableHead>
              <TableHead>
                {t(hasOrigin ? "columns.resources" : "columns.limits")}
              </TableHead>
              <TableHead className="text-end">{t("columns.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {teams.map((team) => (
              <TeamRow
                key={team.id}
                team={team}
                graceDays={graceDays}
                hasOrigin={hasOrigin}
              />
            ))}
          </TableBody>
        </Table>
      </div>
      {/* On a Deplo with Origin these days are in its extension's settings. */}
      {!hasOrigin && <GraceDaysCard days={graceDays} />}
    </div>
  );
}

function TeamsHeader({ count }: { count: number | null }) {
  const t = useTranslations("teams.lifecycle.admin");
  return (
    <PageHeader
      title={
        <span className="flex items-center gap-2">
          {t("title")}
          <Bone box loading={count === null}>
            <Badge variant="secondary" className="tabular-nums">
              {count ?? 0}
            </Badge>
          </Bone>
        </span>
      }
      description={t("description")}
    />
  );
}

function TeamRow({
  team,
  graceDays,
  hasOrigin,
}: {
  team: InstanceTeamDTO;
  graceDays: number;
  hasOrigin: boolean;
}) {
  const t = useTranslations("teams.lifecycle.admin");
  const f = useFormats();
  const router = useRouter();
  const [dialog, setDialog] = React.useState<
    "ceiling" | "quota" | "apps" | null
  >(null);
  async function toggleSmtp() {
    const res = await gqlAction<{
      setTeamSmtp: { open: boolean; notApplied: string[] };
    }>(
      `mutation SetTeamSmtp($teamId: ID!, $open: Boolean!) {
        setTeamSmtp(teamId: $teamId, open: $open) { open notApplied }
      }`,
      { teamId: team.id, open: !team.smtpOpen },
    );
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    if (!res.data) return;
    const { open, notApplied } = res.data.setTeamSmtp;
    toast.success(t(open ? "smtp.opened" : "smtp.closed", { team: team.name }));
    if (notApplied.length)
      toast.warning(t("smtp.notApplied", { servers: f.list(notApplied) }));
    router.refresh();
  }
  const lifecycle = useLifecycleActions(
    { kind: "team", ...team },
    graceDays,
    () => router.refresh(),
  );

  return (
    <TableRow className={cn(team.suspendedAt && "opacity-80")}>
      <TableCell>
        <span className="flex min-w-0 items-center gap-2">
          <TeamAvatar name={team.name} avatarUrl={team.avatarUrl} />
          <span className="truncate font-medium">{team.name}</span>
        </span>
      </TableCell>
      <TableCell className="tabular-nums">{team.memberCount}</TableCell>
      <TableCell className="tabular-nums">{team.appCount}</TableCell>
      <TableCell>
        <StatusBadge state={team} />
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {team.ceiling
          ? t("plan.limited", {
              count: team.ceiling.length,
              total: ALL_CAPABILITIES.length,
            })
          : t("plan.all")}
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        <QuotaSummary quota={team.quota} />
      </TableCell>
      <TableCell className="text-end">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="-me-1"
              aria-label={t("menu", { team: team.name })}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onSelect={() => setDialog("apps")}>
              <AppWindow className="size-4" />
              {t("apps")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog("ceiling")}>
              <SlidersHorizontal className="size-4" />
              {t("editPlan")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog("quota")}>
              <Gauge className="size-4" />
              {t(hasOrigin ? "editQuota" : "editLimits")}
            </DropdownMenuItem>
            {hasOrigin && (
              <DropdownMenuItem onSelect={() => void toggleSmtp()}>
                <Mail className="size-4" />
                {team.smtpOpen ? t("smtp.close") : t("smtp.open")}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            {lifecycle.items}
          </DropdownMenuContent>
        </DropdownMenu>
        {lifecycle.dialogs}
        {dialog === "ceiling" && (
          <CeilingDialog team={team} onClose={() => setDialog(null)} />
        )}
        {dialog === "quota" && (
          <QuotaDialog team={team} onClose={() => setDialog(null)} />
        )}
        {dialog === "apps" && (
          <TeamAppsDialog
            team={team}
            graceDays={graceDays}
            hasOrigin={hasOrigin}
            onClose={() => setDialog(null)}
          />
        )}
      </TableCell>
    </TableRow>
  );
}

function QuotaSummary({ quota }: { quota: InstanceTeamDTO["quota"] }) {
  const t = useTranslations("teams.lifecycle.admin.quota");
  const words = useQuotaWords();
  const f = useFormats();
  if (!quota) return words("none");
  const parts = [
    quota.cpuMillis != null && t("cores", { count: quota.cpuMillis / 1000 }),
    quota.memoryMb != null && f.bytes(quota.memoryMb * 1024 * 1024),
    quota.diskGb != null &&
      t("disk", { size: f.bytes(quota.diskGb * 1024 ** 3) }),
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : words("limited");
}

const SKELETON_TEAMS = ["Acme", "Acme Labs", "Acme Studio"];

export function TeamsPanelSkeleton() {
  const t = useTranslations("teams.lifecycle.admin");
  const words = useQuotaWords();
  const hasOrigin = useHasOrigin();
  return (
    <div className="space-y-6" aria-busy>
      <TeamsHeader count={null} />
      <div className="overflow-x-auto rounded-xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("columns.team")}</TableHead>
              <TableHead>{t("columns.members")}</TableHead>
              <TableHead>{t("columns.apps")}</TableHead>
              <TableHead>{t("columns.status")}</TableHead>
              <TableHead>{t("columns.permissions")}</TableHead>
              <TableHead>
                {t(hasOrigin ? "columns.resources" : "columns.limits")}
              </TableHead>
              <TableHead className="text-end">{t("columns.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {SKELETON_TEAMS.map((name) => (
              <TableRow key={name}>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <Skeleton className="size-6 rounded-full" />
                    <Bone>{name}</Bone>
                  </span>
                </TableCell>
                <TableCell>
                  <Bone>3</Bone>
                </TableCell>
                <TableCell>
                  <Bone>12</Bone>
                </TableCell>
                <TableCell>
                  <Bone>{t("status.active")}</Bone>
                </TableCell>
                <TableCell>
                  <Bone>{t("plan.all")}</Bone>
                </TableCell>
                <TableCell>
                  <Bone>{words("none")}</Bone>
                </TableCell>
                <TableCell />
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
