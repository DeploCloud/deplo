"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { Crown, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { InfoTip } from "@/components/ui/info-tip";
import { Bone } from "@/components/ui/skeleton";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useCanCreateTeam } from "@/components/teams/team-plan";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";

const dangerButton =
  "self-start border-destructive/40 text-destructive hover:bg-destructive-wash-strong hover:text-destructive";

export interface TransferCandidate {
  userId: string;
  username: string;
  name: string;
}

export function TeamDangerZone({
  teamId,
  teamName,
  onlyTeam,
  canDelete,
  canTransfer,
  candidates,
  viewerTwoFactorEnabled,
}: {
  teamId: string;
  teamName: string;
  onlyTeam: boolean;
  canDelete: boolean;
  canTransfer: boolean;
  candidates: TransferCandidate[];
  viewerTwoFactorEnabled: boolean;
}) {
  const t = useTranslations("members.team");
  const canCreateTeam = useCanCreateTeam();
  return (
    <DangerFrame twoColumns={canDelete && canTransfer}>
      {canTransfer && (
        <TransferOwnership
          candidates={candidates}
          viewerTwoFactorEnabled={viewerTwoFactorEnabled}
        />
      )}
      {canDelete && (
        <div className="flex flex-col justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{t("deleteTitle")}</p>
            <p className="mt-1 min-h-[2lh] max-w-md text-xs text-balance text-muted-foreground">
              {!onlyTeam
                ? t("deleteHint")
                : canCreateTeam
                  ? t("onlyTeam")
                  : t("onlyTeamHosting")}
            </p>
          </div>
          <ConfirmAction
            trigger={
              <Button
                variant="outline"
                size="sm"
                className={dangerButton}
                disabled={onlyTeam}
              >
                <Trash2 className="size-4" />
                {t("deleteTitle")}
              </Button>
            }
            title={t("deleteConfirmTitle")}
            description={t.rich("deleteConfirmDescription", {
              name: teamName,
              strong: (c) => <strong>{c}</strong>,
            })}
            consequence={t("deleteConsequence")}
            confirmLabel={t("deleteTitle")}
            successMessage={t("deleted")}
            confirmText={teamName}
            onConfirm={async () => {
              const res = await gqlAction(
                `mutation($teamId: ID!) { deleteTeam(teamId: $teamId) }`,
                { teamId },
              );
              if (res.ok) {
                // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load: the URL and cached pages still name the deleted team
                window.location.assign("/");
              }
              return res;
            }}
          />
        </div>
      )}
    </DangerFrame>
  );
}

function DangerFrame({
  twoColumns,
  children,
}: {
  twoColumns: boolean;
  children: React.ReactNode;
}) {
  const t = useTranslations("members.team");
  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base text-destructive">
          {t("danger")}
          <InfoTip content={t("dangerInfo")} docs="team.overview" />
        </CardTitle>
      </CardHeader>
      <CardContent className={cn("grid gap-6", twoColumns && "md:grid-cols-2")}>
        {children}
      </CardContent>
    </Card>
  );
}

function SectionSkeleton({
  title,
  description,
  action,
  icon: Icon,
}: {
  title: string;
  description: string;
  action: string;
  icon: typeof Crown;
}) {
  return (
    <div className="flex flex-col justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        {/* Two lines either way: a team of one reads the short text, a shared one the long. */}
        <p className="mt-1 min-h-[2lh] max-w-md text-xs text-balance text-muted-foreground">
          <Bone>{description}</Bone>
        </p>
      </div>
      <Bone box>
        <Button variant="outline" size="sm" disabled>
          <Icon className="size-4" />
          {action}
        </Button>
      </Bone>
    </div>
  );
}

export function TeamDangerZoneSkeleton() {
  const t = useTranslations("members");
  return (
    <DangerFrame twoColumns>
      <SectionSkeleton
        title={t("team.transferTitle")}
        description={t("team.alone")}
        action={t("transfer.confirm")}
        icon={Crown}
      />
      <SectionSkeleton
        title={t("team.deleteTitle")}
        description={t("team.onlyTeam")}
        action={t("team.deleteTitle")}
        icon={Trash2}
      />
    </DangerFrame>
  );
}

function TransferOwnership({
  candidates,
  viewerTwoFactorEnabled,
}: {
  candidates: TransferCandidate[];
  viewerTwoFactorEnabled: boolean;
}) {
  const t = useTranslations("members");
  const router = useRouter();
  const [userId, setUserId] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [code, setCode] = React.useState("");
  const alone = candidates.length === 0;
  const target = candidates.find((c) => c.userId === userId) ?? null;

  return (
    <div className="flex flex-col justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{t("team.transferTitle")}</p>
        <p className="mt-1 min-h-[2lh] max-w-md text-xs text-balance text-muted-foreground">
          {alone ? t("team.alone") : t("team.transferHint")}
        </p>
      </div>
      <ConfirmAction
        trigger={
          <Button
            variant="outline"
            size="sm"
            className={dangerButton}
            disabled={alone}
          >
            <Crown className="size-4" />
            {t("transfer.confirm")}
          </Button>
        }
        onOpenChange={(v) => {
          if (!v) {
            setUserId("");
            setPassword("");
            setCode("");
          }
        }}
        title={t("team.transferConfirmTitle")}
        description={
          target
            ? t.rich("transfer.description", {
                username: target.username,
                strong: (c) => <strong>{c}</strong>,
              })
            : t("team.transferPick")
        }
        consequence={t("transfer.consequence")}
        confirmLabel={t("transfer.confirm")}
        confirmText={target?.username}
        confirmDisabled={
          !target || !password || (viewerTwoFactorEnabled && !code)
        }
        successMessage={t("transfer.success")}
        extra={
          <div className="grid gap-4">
            <div className="space-y-2">
              <Label htmlFor="transfer-target">{t("team.newOwner")}</Label>
              <Select value={userId} onValueChange={setUserId}>
                <SelectTrigger id="transfer-target" className="w-full">
                  <SelectValue placeholder={t("team.pickMember")} />
                </SelectTrigger>
                <SelectContent>
                  {candidates.map((c) => (
                    <SelectItem key={c.userId} value={c.userId}>
                      {t("team.candidate", {
                        name: c.name,
                        username: c.username,
                      })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="transfer-password">{t("password")}</Label>
              <RevealInput
                id="transfer-password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {viewerTwoFactorEnabled && (
              <div className="space-y-2">
                <Label htmlFor="transfer-code">{t("code")}</Label>
                <Input
                  id="transfer-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </div>
            )}
          </div>
        }
        onConfirm={async () => {
          const res = await gqlAction(
            `mutation ($userId: ID!, $password: String!, $code: String) {
              transferTeamOwnership(userId: $userId, password: $password, code: $code)
            }`,
            { userId, password, code: code || null },
          );
          if (res.ok) router.refresh();
          return res;
        }}
      />
    </div>
  );
}
