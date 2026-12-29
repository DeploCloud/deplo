"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RevealInput } from "@/components/ui/password-field";
import { Label } from "@/components/ui/label";
import { InfoTip } from "@/components/ui/info-tip";
import { gqlAction } from "@/lib/graphql-client";
import type { PublicUser } from "@/lib/types/identity";
import { PendingLabel } from "./account-panel-skeleton";

export function EmailCard({ user }: { user: PublicUser }) {
  const t = useTranslations("account.email");
  const tc = useTranslations("common");
  const tp = useTranslations("security.password");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [email, setEmail] = React.useState(user.email);
  const [password, setPassword] = React.useState("");
  const dirty = email.trim().toLowerCase() !== user.email;

  function save(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await gqlAction(
        `mutation ($email: String!, $currentPassword: String!) { updateEmail(email: $email, currentPassword: $currentPassword) }`,
        { email, currentPassword: password },
      );
      if (res.ok) {
        toast.success(t("updated"));
        setPassword("");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <EmailFrame>
      <form className="flex flex-1 flex-col gap-4" onSubmit={save}>
        <div className="space-y-2">
          <Label htmlFor="acct-email">{tc("email")}</Label>
          <Input
            id="acct-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="acct-email-pw">{tp("current")}</Label>
          <RevealInput
            id="acct-email-pw"
            autoComplete="current-password"
            placeholder={tp("currentPlaceholder")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div className="mt-auto flex justify-end">
          <Button
            type="submit"
            size="sm"
            disabled={pending || !dirty || !password}
          >
            <PendingLabel pending={pending}>{t("update")}</PendingLabel>
          </Button>
        </div>
      </form>
    </EmailFrame>
  );
}

export function EmailFrame({ children }: { children: React.ReactNode }) {
  const t = useTranslations("account.email");
  const tc = useTranslations("common");
  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {tc("email")}
          <InfoTip content={t("info")} docs="team.security" />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">{children}</CardContent>
    </Card>
  );
}
