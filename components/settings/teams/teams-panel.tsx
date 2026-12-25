"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  CalendarClock,
  CirclePause,
  CirclePlay,
  MoreHorizontal,
  SlidersHorizontal,
  Trash2,
  Undo2,
} from "lucide-react";
import { useRouter } from "@/lib/nav";
import { gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { ALL_CAPABILITIES } from "@/lib/types/identity";
import { PAY_URL_MAX } from "@/lib/types/team";
import type { InstanceTeamDTO } from "@/lib/data/team-lifecycle/list";
import { PageHeader } from "@/components/shared/page-header";
import { TeamAvatar } from "@/components/shared/user-avatar";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { SuspendedBadge } from "@/components/teams/suspended-badge";
import { Badge } from "@/components/ui/badge";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SimpleTooltip } from "@/components/ui/tooltip";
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
import { GraceDaysCard } from "./grace-days-card";

type Switch = { failed: { name: string }[] };

export function TeamsPanel({
  teams,
  graceDays,
}: {
  teams: InstanceTeamDTO[];
  graceDays: number;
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
              <TableHead className="text-end">{t("columns.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {teams.map((team) => (
              <TeamRow key={team.id} team={team} graceDays={graceDays} />
            ))}
          </TableBody>
        </Table>
      </div>
      <GraceDaysCard days={graceDays} />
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

function StatusBadge({ team }: { team: InstanceTeamDTO }) {
  const t = useTranslations("teams.lifecycle.admin");
  const f = useFormats();
  const badge = team.closesAt ? (
    <Badge variant="destructive" className="gap-1">
      <CalendarClock className="size-3" />
      {t("status.closing", { date: f.date(team.closesAt) })}
    </Badge>
  ) : team.suspendedAt ? (
    <SuspendedBadge label={t("status.suspended")} />
  ) : (
    <span className="text-muted-foreground">{t("status.active")}</span>
  );
  return team.suspendedReason ? (
    <SimpleTooltip content={t("reasonTip", { reason: team.suspendedReason })}>
      <span className="inline-flex">{badge}</span>
    </SimpleTooltip>
  ) : (
    badge
  );
}

function failedToast(
  res: { ok: boolean; data?: unknown },
  message: (count: number, names: string) => string,
) {
  const failed = res.ok ? (res.data as Switch).failed : [];
  if (failed.length)
    toast.warning(message(failed.length, failed.map((x) => x.name).join(", ")));
}

function TeamRow({
  team,
  graceDays,
}: {
  team: InstanceTeamDTO;
  graceDays: number;
}) {
  const t = useTranslations("teams.lifecycle.admin");
  const f = useFormats();
  const router = useRouter();
  const [dialog, setDialog] = React.useState<
    "suspend" | "reactivate" | "close" | "keep" | "ceiling" | null
  >(null);
  const [reason, setReason] = React.useState("");
  const reasonId = React.useId();
  const [payUrl, setPayUrl] = React.useState("");
  const payUrlId = React.useId();
  const [closesAt, setClosesAt] = React.useState(0);
  const closesOn = f.date(new Date(closesAt));
  const opener = (d: typeof dialog) => (open: boolean) =>
    setDialog(open ? d : null);
  const reasonField = (
    <div className="space-y-2">
      <Label htmlFor={reasonId}>{t("reason")}</Label>
      <Input
        id={reasonId}
        value={reason}
        maxLength={200}
        placeholder={t("reasonPlaceholder")}
        onChange={(e) => setReason(e.target.value)}
      />
    </div>
  );
  const payUrlField = (
    <div className="space-y-2">
      <Label htmlFor={payUrlId}>{t("payUrl")}</Label>
      <Input
        id={payUrlId}
        type="url"
        inputMode="url"
        value={payUrl}
        maxLength={PAY_URL_MAX}
        placeholder={t("payUrlPlaceholder")}
        onChange={(e) => setPayUrl(e.target.value)}
      />
      <p className="text-xs text-muted-foreground">{t("payUrlHint")}</p>
    </div>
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
        <StatusBadge team={team} />
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {team.ceiling
          ? t("plan.limited", {
              count: team.ceiling.length,
              total: ALL_CAPABILITIES.length,
            })
          : t("plan.all")}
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
            <DropdownMenuItem onSelect={() => setDialog("ceiling")}>
              <SlidersHorizontal className="size-4" />
              {t("editPlan")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {!team.suspendedAt && (
              <DropdownMenuItem onSelect={() => setDialog("suspend")}>
                <CirclePause className="size-4" />
                {t("suspend")}
              </DropdownMenuItem>
            )}
            {team.suspendedAt && !team.closesAt && (
              <DropdownMenuItem onSelect={() => setDialog("reactivate")}>
                <CirclePlay className="size-4" />
                {t("reactivate")}
              </DropdownMenuItem>
            )}
            {team.closesAt && (
              <DropdownMenuItem onSelect={() => setDialog("keep")}>
                <Undo2 className="size-4" />
                {t("cancelClose")}
              </DropdownMenuItem>
            )}
            {!team.closesAt && (
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => {
                  setClosesAt(Date.now() + graceDays * 86_400_000);
                  setDialog("close");
                }}
              >
                <Trash2 className="size-4" />
                {t("close")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <ConfirmAction
          open={dialog === "suspend"}
          onOpenChange={opener("suspend")}
          title={t("suspendTitle", { team: team.name })}
          description={t("suspendDescription")}
          confirmLabel={t("suspend")}
          successMessage={t("suspended")}
          extra={
            <div className="space-y-4">
              {reasonField}
              {payUrlField}
            </div>
          }
          onConfirm={async () => {
            const res = await gqlAction<{ suspendTeam: Switch }, Switch>(
              `mutation ($id: ID!, $reason: String, $payUrl: String) { suspendTeam(teamId: $id, reason: $reason, payUrl: $payUrl) { failed { name } } }`,
              { id: team.id, reason: reason || null, payUrl: payUrl || null },
              (d) => d.suspendTeam,
            );
            failedToast(res, (count, names) =>
              t("notStopped", { count, names }),
            );
            router.refresh();
            return res;
          }}
        />
        <ConfirmAction
          open={dialog === "reactivate"}
          onOpenChange={opener("reactivate")}
          variant="default"
          title={t("reactivateTitle", { team: team.name })}
          description={t("reactivateDescription")}
          confirmLabel={t("reactivate")}
          successMessage={t("reactivated")}
          onConfirm={async () => {
            const res = await gqlAction<{ reactivateTeam: Switch }, Switch>(
              `mutation ($id: ID!) { reactivateTeam(teamId: $id) { failed { name } } }`,
              { id: team.id },
              (d) => d.reactivateTeam,
            );
            failedToast(res, (count, names) =>
              t("notStarted", { count, names }),
            );
            router.refresh();
            return res;
          }}
        />
        <ConfirmAction
          open={dialog === "close"}
          onOpenChange={opener("close")}
          title={t("closeTitle", { team: team.name })}
          description={t("closeDescription", { date: closesOn })}
          confirmLabel={t("close")}
          confirmText={team.slug}
          successMessage={t("closing", { date: closesOn })}
          extra={team.suspendedAt ? undefined : reasonField}
          onConfirm={async () => {
            const res = await gqlAction(
              `mutation ($id: ID!, $reason: String) { closeTeam(teamId: $id, reason: $reason) }`,
              { id: team.id, reason: reason || null },
            );
            router.refresh();
            return res;
          }}
        />
        <ConfirmAction
          open={dialog === "keep"}
          onOpenChange={opener("keep")}
          variant="default"
          title={t("cancelCloseTitle", { team: team.name })}
          description={t("cancelCloseDescription")}
          confirmLabel={t("cancelClose")}
          successMessage={t("closeCancelled")}
          onConfirm={async () => {
            const res = await gqlAction(
              `mutation ($id: ID!) { cancelTeamClosure(teamId: $id) }`,
              { id: team.id },
            );
            router.refresh();
            return res;
          }}
        />
        {dialog === "ceiling" && (
          <CeilingDialog team={team} onClose={() => setDialog(null)} />
        )}
      </TableCell>
    </TableRow>
  );
}

const SKELETON_TEAMS = ["Acme", "Acme Labs", "Acme Studio"];

export function TeamsPanelSkeleton() {
  const t = useTranslations("teams.lifecycle.admin");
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
                <TableCell />
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
