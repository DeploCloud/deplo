"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { TwoFactorLockGraphic } from "@/components/art/scenes";
import { ScreenMessage } from "@/components/shared/screen-message";
import { TeamLinks, type TeamLink } from "@/components/teams/team-links";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { DocsLink } from "@/components/ui/docs-link";

// Every dashboard page may show this screen; almost none opens the wizard.
const TwoFactorWizard = dynamic(() =>
  import("./two-factor-wizard").then((m) => m.TwoFactorWizard),
);
const AddPasskeyDialog = dynamic(() =>
  import("./add-passkey-dialog").then((m) => m.AddPasskeyDialog),
);

export function TwoFactorLockScreen({
  reason = "",
  otherTeams = [],
  hasPasskey = false,
  staff = false,
  panelUrl = null,
  rpId = null,
}: {
  reason?: string;
  staff?: boolean;
  otherTeams?: TeamLink[];
  hasPasskey?: boolean;
  panelUrl?: string | null;
  rpId?: string | null;
}) {
  const t = useTranslations("security.lock");
  const [wizard, setWizard] = React.useState(false);
  const [passkey, setPasskey] = React.useState(false);

  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <ScreenMessage
        graphic={<TwoFactorLockGraphic className="h-auto w-70 max-w-full" />}
        title={t("title")}
        description={
          staff ? (
            t("staffDescription")
          ) : (
            <>
              {t("description", { team: reason })}{" "}
              <DocsLink topic="team.requireTwoFactor" />
            </>
          )
        }
      >
        {!hasPasskey && (
          <Button onClick={() => setWizard(true)}>{t("turnOn")}</Button>
        )}
        {(hasPasskey || (!staff && rpId)) && (
          <p className="text-sm text-balance text-muted-foreground">
            {hasPasskey
              ? t("usePasskey")
              : t.rich("addPasskey", {
                  link: (c) => (
                    <button
                      type="button"
                      onClick={() => setPasskey(true)}
                      className="cursor-pointer underline underline-offset-4 hover:text-foreground"
                    >
                      {c}
                    </button>
                  ),
                })}
          </p>
        )}
        {otherTeams.length > 0 && (
          <div className="mt-4 w-full max-w-90 space-y-3">
            <p className="text-sm text-balance text-muted-foreground">
              {t("switchTeam")}
            </p>
            <TeamLinks teams={otherTeams} />
          </div>
        )}
        <SignOutButton className="w-auto" />
      </ScreenMessage>

      <TwoFactorWizard open={wizard} onOpenChange={setWizard} />
      {rpId && (
        <AddPasskeyDialog
          panelUrl={panelUrl}
          rpId={rpId}
          needsCode={false}
          open={passkey}
          onOpenChange={setPasskey}
        />
      )}
    </div>
  );
}
