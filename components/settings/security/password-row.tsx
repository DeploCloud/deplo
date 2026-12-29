"use client";

import * as React from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";

import { useTranslations } from "next-intl";

import { Collapse } from "@/components/shared/collapse";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { InfoTip } from "@/components/ui/info-tip";
import { PasswordField, RevealInput } from "@/components/ui/password-field";
import { passwordMeetsPolicy } from "@/lib/password-policy";
import { gqlAction } from "@/lib/graphql-client";
import { Spinner } from "@/components/ui/spinner";
import { SecurityRow } from "./security-row";

const CHANGE_PASSWORD = /* GraphQL */ `
  mutation ChangePassword($currentPassword: String!, $newPassword: String!) {
    changePassword(currentPassword: $currentPassword, newPassword: $newPassword)
  }
`;

export function PasswordRow({
  twoFactorEnabled,
}: {
  twoFactorEnabled: boolean;
}) {
  const t = useTranslations("security.password");
  const tc = useTranslations("common");
  const [open, setOpen] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [confirm, setConfirm] = React.useState("");

  function toggle(next: boolean) {
    setOpen(next);
    setCurrent("");
    setNext("");
    setConfirm("");
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (next !== confirm) {
      toast.error(t("mismatch"));
      return;
    }
    startTransition(async () => {
      const res = await gqlAction(CHANGE_PASSWORD, {
        currentPassword: current,
        newPassword: next,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(twoFactorEnabled ? t("changedSignIn") : t("changedOthers"));
      toggle(false);
    });
  }

  return (
    <SecurityRow
      icon={KeyRound}
      title={t("title")}
      tip={
        <InfoTip
          content={twoFactorEnabled ? t("infoAll") : t("infoOthers")}
          docs="team.password"
        />
      }
      description={t("hint")}
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          aria-expanded={open}
          onClick={() => toggle(!open)}
        >
          {open ? tc("cancel") : t("change")}
        </Button>
      }
    >
      <Collapse open={open} className="pt-5 pb-1 sm:ps-9">
        <form onSubmit={onSubmit} method="post" className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="acct-current">{t("current")}</Label>
            <RevealInput
              id="acct-current"
              name="currentPassword"
              autoComplete="current-password"
              placeholder={t("currentPlaceholder")}
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </div>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <PasswordField
              id="acct-new"
              name="newPassword"
              label={t("new")}
              value={next}
              onChange={setNext}
            />
            <div className="space-y-2">
              <Label htmlFor="acct-confirm">{t("confirm")}</Label>
              <RevealInput
                id="acct-confirm"
                name="confirmPassword"
                autoComplete="new-password"
                placeholder={t("confirmPlaceholder")}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
          </div>
          <div className="flex justify-end">
            <Button
              type="submit"
              size="sm"
              disabled={pending || !current || !passwordMeetsPolicy(next)}
            >
              {pending && <Spinner className="size-4" />}
              {t("change")}
            </Button>
          </div>
        </form>
      </Collapse>
    </SecurityRow>
  );
}
