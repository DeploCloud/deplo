"use client";

import * as React from "react";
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
import { TwoFactorWizard } from "./two-factor-wizard";
import { gqlAction } from "@/lib/graphql-client";
import { DocsLink } from "@/components/ui/docs-link";

export function TwoFactorLockScreen({
  reason,
  otherTeams,
  hasPasskey = false,
}: {
  reason: string;
  otherTeams: {
    id: string;
    name: string;
    slug: string;
    avatarUrl: string | null;
  }[];
  hasPasskey?: boolean;
}) {
  const t = useTranslations("security.lock");
  const tc = useTranslations("common");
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
            {t("description", { team: reason })}{" "}
            <DocsLink topic="team.requireTwoFactor" />
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!hasPasskey && (
            <Button className="w-full" onClick={() => setWizard(true)}>
              {t("turnOn")}
            </Button>
          )}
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
            <Button
              variant="ghost"
              size="sm"
              className="w-full"
              onClick={async () => {
                await gqlAction(`mutation { logout }`, {});
                // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load drops the signed-out session's cached pages
                window.location.assign("/login");
              }}
            >
              {tc("signOut")}
            </Button>
          </div>
        </CardContent>
      </Card>

      <TwoFactorWizard open={wizard} onOpenChange={setWizard} />
    </div>
  );
}
