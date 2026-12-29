"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { Crown, UserMinus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import { Label } from "@/components/ui/label";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gqlAction } from "@/lib/graphql-client";
import type { MemberDTO } from "@/lib/data/members/roster";

export function TransferOwnership({
  member,
  viewerTwoFactorEnabled,
}: {
  member: MemberDTO;
  viewerTwoFactorEnabled: boolean;
}) {
  const t = useTranslations("members");
  const router = useRouter();
  const [confirmTransfer, setConfirmTransfer] = React.useState(false);
  const [transferPassword, setTransferPassword] = React.useState("");
  const [transferCode, setTransferCode] = React.useState("");
  return (
    <>
      <Card className="border-destructive/40">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
          <div className="min-w-0">
            <p className="text-sm font-medium">{t("detail.transferTitle")}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("detail.transferDescription", {
                username: member.username,
              })}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="border-destructive/40 text-destructive hover:bg-destructive-wash-strong hover:text-destructive"
            onClick={() => setConfirmTransfer(true)}
          >
            <Crown className="size-4" />
            {t("detail.transfer")}
          </Button>
        </CardContent>
      </Card>
      <ConfirmAction
        open={confirmTransfer}
        onOpenChange={(v) => {
          setConfirmTransfer(v);
          if (!v) {
            setTransferPassword("");
            setTransferCode("");
          }
        }}
        title={t("detail.transferConfirmTitle", {
          username: member.username,
        })}
        description={t.rich("transfer.description", {
          username: member.username,
          strong: (c) => <strong>{c}</strong>,
        })}
        consequence={t("transfer.consequence")}
        confirmLabel={t("transfer.confirm")}
        confirmText={member.username}
        successMessage={t("transfer.success")}
        extra={
          <div className="grid gap-4">
            <div className="space-y-2">
              <Label htmlFor="transfer-password">{t("password")}</Label>
              <RevealInput
                id="transfer-password"
                autoComplete="current-password"
                value={transferPassword}
                onChange={(e) => setTransferPassword(e.target.value)}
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
                  value={transferCode}
                  onChange={(e) => setTransferCode(e.target.value)}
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
            {
              userId: member.userId,
              password: transferPassword,
              code: transferCode || null,
            },
          );
          if (res.ok) router.refresh();
          return res;
        }}
      />
    </>
  );
}

export function RemoveMember({ member }: { member: MemberDTO }) {
  const t = useTranslations("members");
  const tc = useTranslations("common");
  const router = useRouter();
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  return (
    <>
      <Card className="border-destructive/40">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6">
          <div className="min-w-0">
            <p className="text-sm font-medium">{t("detail.removeTitle")}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("detail.removeDescription")}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="border-destructive/40 text-destructive hover:bg-destructive-wash-strong hover:text-destructive"
            onClick={() => setConfirmRemove(true)}
          >
            <UserMinus className="size-4" />
            {tc("remove")}
          </Button>
        </CardContent>
      </Card>
      <ConfirmAction
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={t("detail.removeConfirmTitle")}
        description={t.rich("detail.removeConfirmDescription", {
          username: member.username,
          strong: (c) => <strong>{c}</strong>,
        })}
        confirmLabel={t("detail.removeConfirm")}
        successMessage={t("detail.removed")}
        onConfirm={async () => {
          const res = await gqlAction(
            `mutation($userId: ID!) { removeMember(userId: $userId) }`,
            { userId: member.userId },
          );
          if (res.ok) {
            router.push("/settings/members");
            router.refresh();
          }
          return res;
        }}
      />
    </>
  );
}
