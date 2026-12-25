"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "@/components/ui/link";
import { ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { TeamAvatar } from "@/components/shared/user-avatar";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { DocsLink } from "@/components/ui/docs-link";

// Every dashboard page may show this screen; almost none opens the wizard.
const TwoFactorWizard = dynamic(() =>
  import("./two-factor-wizard").then((m) => m.TwoFactorWizard),
);

export function TwoFactorLockScreen({
  reason = "",
  otherTeams = [],
  hasPasskey = false,
  staff = false,
}: {
  reason?: string;
  staff?: boolean;
  otherTeams?: {
    id: string;
    name: string;
    slug: string;
    avatarUrl: string | null;
  }[];
  hasPasskey?: boolean;
}) {
  const t = useTranslations("security.lock");
  const [wizard, setWizard] = React.useState(false);

  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="mb-2 flex size-10 items-center justify-center rounded-full bg-[var(--warning)]/10">
            <ShieldAlert className="size-5 text-[var(--warning)]" />
          </div>
          <CardTitle>{t("title")}</CardTitle>
          <CardDescription>
            {staff ? (
              t("staffDescription")
            ) : (
              <>
                {t("description", { team: reason })}{" "}
                <DocsLink topic="team.requireTwoFactor" />
              </>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!hasPasskey && (
            <Button className="w-full" onClick={() => setWizard(true)}>
              {t("turnOn")}
            </Button>
          )}
          {(!staff || hasPasskey) && (
            <p className="text-center text-sm text-balance text-muted-foreground">
              {hasPasskey
                ? t("usePasskey")
                : t.rich("addPasskey", {
                    link: (c) => (
                      <Link
                        href="/settings/security"
                        className="underline underline-offset-4 hover:text-foreground"
                      >
                        {c}
                      </Link>
                    ),
                  })}
            </p>
          )}

          {otherTeams.length > 0 && (
            <div className="space-y-2 border-t border-border pt-4">
              <p className="text-sm text-muted-foreground">{t("switchTeam")}</p>
              <div className="flex flex-wrap gap-2">
                {otherTeams.map((team) => (
                  <Button key={team.id} asChild variant="outline" size="sm">
                    <Link href={`/${team.slug}`}>
                      <TeamAvatar
                        name={team.name}
                        avatarUrl={team.avatarUrl}
                        size="sm"
                      />
                      {team.name}
                    </Link>
                  </Button>
                ))}
              </div>
            </div>
          )}

          <div className="border-t border-border pt-4">
            <SignOutButton />
          </div>
        </CardContent>
      </Card>

      <TwoFactorWizard open={wizard} onOpenChange={setWizard} />
    </div>
  );
}
