"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  Fingerprint,
  KeyRound,
  MonitorSmartphone,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Bone, InputBone, Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { RevealInput } from "@/components/ui/password-field";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";
import { ProfileFrame, HandleLabel } from "./profile-card";
import { EmailFrame } from "./email-card";
import { SecurityShortcuts } from "./account-panel";

export function PendingLabel({
  pending,
  children,
}: {
  pending: boolean;
  children: React.ReactNode;
}) {
  return (
    <span className="grid place-items-center">
      <span className={cn("col-start-1 row-start-1", pending && "invisible")}>
        {children}
      </span>
      {pending && <Spinner className="col-start-1 row-start-1 size-4" />}
    </span>
  );
}

export function AccountPanelSkeleton() {
  const t = useTranslations("account.profile");
  const ts = useTranslations("account.shortcuts");
  const te = useTranslations("account.email");
  const tc = useTranslations("common");
  const tp = useTranslations("security.password");
  const tk = useTranslations("security.passkeys");
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <ProfileFrame>
          <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1.5">
            <Skeleton className="col-start-1 row-start-1 size-16 rounded-full" />
            <div className="col-start-2 row-start-1 min-w-0">
              <div className="min-w-0">
                <p className="truncate text-base font-medium">
                  <Bone>{t("sampleName")}</Bone>
                </p>
                <p className="mt-1 truncate text-sm text-muted-foreground">
                  <Bone>@{t("sampleHandle")}</Bone>
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <Bone box>
                    <Badge className="gap-1 px-1.5 py-0">
                      <KeyRound className="size-3" />
                      {t("twoFactorOn")}
                    </Badge>
                  </Bone>
                </div>
              </div>
            </div>
          </div>
          <div className="mt-auto space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>{t("displayName")}</Label>
                <InputBone value={t("sampleName")} />
              </div>
              <div className="space-y-2">
                <HandleLabel />
                <div className="relative">
                  <span className="pointer-events-none absolute top-1/2 left-3 z-10 -translate-y-1/2 font-mono text-sm text-muted-foreground">
                    @
                  </span>
                  <InputBone
                    value={t("sampleHandle")}
                    className="pl-7 font-mono"
                  />
                </div>
              </div>
            </div>
          </div>
        </ProfileFrame>
        <EmailFrame>
          <div className="flex flex-1 flex-col gap-4">
            <div className="space-y-2">
              <Label>{tc("email")}</Label>
              <InputBone value="name@example.com" />
            </div>
            <div className="space-y-2">
              <Label>{tp("current")}</Label>
              <RevealInput
                readOnly
                tabIndex={-1}
                placeholder={tp("currentPlaceholder")}
              />
            </div>
            <div className="mt-auto flex justify-end">
              <Button size="sm" disabled>
                <PendingLabel pending={false}>{te("update")}</PendingLabel>
              </Button>
            </div>
          </div>
        </EmailFrame>
      </div>
      <SecurityShortcuts
        shortcuts={[
          {
            icon: KeyRound,
            label: tc("password.label"),
            status: ts("changeHere"),
          },
          { icon: ShieldCheck, label: ts("twoFactor") },
          { icon: Fingerprint, label: tk("title") },
          { icon: MonitorSmartphone, label: ts("sessions") },
        ]}
      />
    </div>
  );
}
