"use client";

import {
  AlertTriangle,
  Ban,
  Fingerprint,
  ShieldOff,
  Trash2,
  UserCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DeleteUserDialog } from "@/components/settings/users/delete-user-dialog";
import type { ActionResult } from "@/lib/result";
import { ActionRow, Section } from "./section-shell";

export function SecondFactorsSection({
  pending,
  onRemovePasskeys,
}: {
  pending: boolean;
  onRemovePasskeys: () => void;
}) {
  const t = useTranslations("account.userEditor.secondFactors");
  const tc = useTranslations("common");
  return (
    <Section icon={ShieldOff} title={t("title")}>
      <ActionRow
        title={t("removePasskeys")}
        info={t("removePasskeysInfo")}
        docs="team.passkeys"
        action={
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={onRemovePasskeys}
          >
            <Fingerprint className="size-4" />
            {tc("remove")}
          </Button>
        }
      />
    </Section>
  );
}

export function DangerZone({
  suspended,
  twoFactorEnabled,
  pending,
  onResetTwoFactor,
  onSuspend,
  onReactivate,
  onDelete,
}: {
  suspended: boolean;
  twoFactorEnabled: boolean;
  pending: boolean;
  onResetTwoFactor: () => void;
  onSuspend: () => void;
  onReactivate: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("account.userEditor.danger");
  const tm = useTranslations("members.users");
  const tc = useTranslations("common");
  return (
    <Section
      icon={AlertTriangle}
      title={t("title")}
      tone="destructive"
      info={t("info")}
      docs="instance.users"
    >
      {twoFactorEnabled && (
        <ActionRow
          title={t("resetTwoFactor")}
          info={t("resetTwoFactorInfo")}
          docs="team.twoFactor"
          action={
            <Button
              variant="outline"
              size="sm"
              className="border-destructive/40 text-destructive hover:bg-destructive-wash-strong hover:text-destructive"
              disabled={pending}
              onClick={onResetTwoFactor}
            >
              <ShieldOff className="size-4" />
              {tc("reset")}
            </Button>
          }
        />
      )}
      <ActionRow
        title={suspended ? tm("reactivate") : tm("suspend")}
        info={suspended ? t("reactivateInfo") : t("suspendInfo")}
        docs="instance.users"
        action={
          suspended ? (
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={onReactivate}
            >
              <UserCheck className="size-4" />
              {t("reactivate")}
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="border-destructive/40 text-destructive hover:bg-destructive-wash-strong hover:text-destructive"
              disabled={pending}
              onClick={onSuspend}
            >
              <Ban className="size-4" />
              {t("suspend")}
            </Button>
          )
        }
      />
      <ActionRow
        title={t("delete")}
        info={t("deleteInfo")}
        docs="instance.users"
        action={
          <Button
            variant="destructive"
            size="sm"
            disabled={pending}
            onClick={onDelete}
          >
            <Trash2 className="size-4" />
            {t("deleteButton")}
          </Button>
        }
      />
    </Section>
  );
}

export function AccountConfirmDialogs({
  userId,
  username,
  passkeyCount,
  confirmSuspend,
  onConfirmSuspendChange,
  onSuspend,
  confirmResetTwoFactor,
  onConfirmResetTwoFactorChange,
  onResetTwoFactor,
  confirmResetPasskeys,
  onConfirmResetPasskeysChange,
  onResetPasskeys,
  confirmDelete,
  onConfirmDeleteChange,
  onDeleted,
}: {
  userId: string;
  username: string;
  passkeyCount: number;
  confirmSuspend: boolean;
  onConfirmSuspendChange: (v: boolean) => void;
  onSuspend: () => Promise<ActionResult<unknown>>;
  confirmResetTwoFactor: boolean;
  onConfirmResetTwoFactorChange: (v: boolean) => void;
  onResetTwoFactor: () => Promise<ActionResult<unknown>>;
  confirmResetPasskeys: boolean;
  onConfirmResetPasskeysChange: (v: boolean) => void;
  onResetPasskeys: () => Promise<ActionResult<unknown>>;
  confirmDelete: boolean;
  onConfirmDeleteChange: (v: boolean) => void;
  onDeleted: () => void;
}) {
  const t = useTranslations("account.userEditor.confirm");
  const tm = useTranslations("members.users");
  const td = useTranslations("account.userEditor.danger");
  const ts = useTranslations("account.userEditor.secondFactors");
  return (
    <>
      <ConfirmAction
        open={confirmSuspend}
        onOpenChange={onConfirmSuspendChange}
        title={tm("suspendTitle", { username })}
        description={t("suspendDescription")}
        consequence={t("suspendConsequence")}
        confirmLabel={tm("suspend")}
        successMessage={tm("suspended")}
        onConfirm={onSuspend}
      />
      <ConfirmAction
        open={confirmResetTwoFactor}
        onOpenChange={onConfirmResetTwoFactorChange}
        title={t("resetTitle", { username })}
        description={t("resetDescription")}
        consequence={t("resetConsequence")}
        confirmLabel={td("resetTwoFactor")}
        successMessage={t("resetDone")}
        optimistic
        onConfirm={onResetTwoFactor}
      />
      <ConfirmAction
        open={confirmResetPasskeys}
        onOpenChange={onConfirmResetPasskeysChange}
        title={t("passkeysTitle", { count: passkeyCount, username })}
        description={t("passkeysDescription")}
        consequence={t("passkeysConsequence")}
        confirmLabel={ts("removePasskeys")}
        variant="default"
        successMessage={t("passkeysDone")}
        optimistic
        onConfirm={onResetPasskeys}
      />
      {confirmDelete && (
        <DeleteUserDialog
          userId={userId}
          username={username}
          open={confirmDelete}
          onOpenChange={onConfirmDeleteChange}
          onDeleted={onDeleted}
        />
      )}
    </>
  );
}
