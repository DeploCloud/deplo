"use client";

import * as React from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { InfoTip } from "@/components/ui/info-tip";
import { PasswordField, RevealInput } from "@/components/ui/password-field";
import { passwordMeetsPolicy } from "@/lib/password-policy";
import { gqlAction } from "@/lib/graphql-client";

const CHANGE_PASSWORD = /* GraphQL */ `
  mutation ChangePassword($currentPassword: String!, $newPassword: String!) {
    changePassword(currentPassword: $currentPassword, newPassword: $newPassword)
  }
`;

export function PasswordCard({
  twoFactorEnabled,
}: {
  twoFactorEnabled: boolean;
}) {
  const t = useTranslations("security.password");
  const [pending, startTransition] = React.useTransition();
  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [confirm, setConfirm] = React.useState("");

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
      setCurrent("");
      setNext("");
      setConfirm("");
    });
  }

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {t("title")}
          <InfoTip
            content={twoFactorEnabled ? t("infoAll") : t("infoOthers")}
            docs="team.password"
          />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        <form
          onSubmit={onSubmit}
          method="post"
          className="flex flex-1 flex-col gap-4"
        >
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
          <div className="grid items-start gap-4 xl:grid-cols-2">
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
          <div className="mt-auto flex justify-end">
            <Button
              type="submit"
              size="sm"
              disabled={pending || !current || !passwordMeetsPolicy(next)}
            >
              {pending && <Loader2 className="size-4 animate-spin" />}
              {t("change")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
