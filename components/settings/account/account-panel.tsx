"use client";

import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import {
  ChevronRight,
  Fingerprint,
  KeyRound,
  MonitorSmartphone,
  ShieldCheck,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AccountGraphic } from "@/components/settings/account/account-graphic";
import { Bone } from "@/components/ui/skeleton";
import { InfoTip } from "@/components/ui/info-tip";
import type { PublicUser } from "@/lib/types/identity";
import { ProfileCard } from "./profile-card";
import { EmailCard } from "./email-card";

export function AccountPanel({
  user,
  passkeys,
  sessions,
}: {
  user: PublicUser;
  passkeys: number;
  sessions: number;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <ProfileCard user={user} />
        <EmailCard user={user} />
      </div>
      <SecurityCard
        twoFactorEnabled={user.twoFactorEnabled}
        passkeys={passkeys}
        sessions={sessions}
      />
    </div>
  );
}

function SecurityCard({
  twoFactorEnabled,
  passkeys,
  sessions,
}: {
  twoFactorEnabled: boolean;
  passkeys: number;
  sessions: number;
}) {
  const t = useTranslations("account.shortcuts");
  const tc = useTranslations("common");
  const tp = useTranslations("security.passkeys");
  const shortcuts = [
    { icon: KeyRound, label: tc("password.label"), status: t("changeHere") },
    {
      icon: ShieldCheck,
      label: t("twoFactor"),
      status: twoFactorEnabled ? tc("on") : tc("off"),
    },
    {
      icon: Fingerprint,
      label: tp("title"),
      status:
        passkeys === 0 ? t("noPasskeys") : t("passkeys", { count: passkeys }),
    },
    {
      icon: MonitorSmartphone,
      label: t("sessions"),
      status: t("activeSessions", { count: sessions }),
    },
  ];

  return <SecurityShortcuts shortcuts={shortcuts} />;
}

export function SecurityShortcuts({
  shortcuts,
}: {
  shortcuts: { icon: typeof KeyRound; label: string; status?: string }[];
}) {
  const t = useTranslations("security.page");
  const tc = useTranslations("common");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex w-fit items-center gap-2 text-base">
          {t("title")}
          <InfoTip content={t("description")} docs="team.security" />
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col items-center gap-6 sm:flex-row">
        <AccountGraphic className="h-auto w-21" />
        <div className="grid w-full flex-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {shortcuts.map((s) => (
            <Link
              key={s.label}
              href="/settings/security"
              className="group flex items-center gap-3 rounded-xl border border-border p-3 transition-colors hover:border-foreground/20 hover:bg-accent"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-secondary">
                <s.icon className="size-4 text-muted-foreground" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{s.label}</p>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {s.status ?? <Bone>{tc("loading")}</Bone>}
                </p>
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
